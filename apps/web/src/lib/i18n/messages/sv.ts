// "Venue" is "arrangör" (the publishing account, not a room). `evenemang` is
// invariant in the plural, so identical `one`/`other` forms are correct.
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
  'nav.add': 'Ny',
  'nav.activity': 'Aktivitet',
  'nav.primary': 'Huvudmeny',
  'header.accountMenu': '{label}, kontomeny',

  'language.label': 'Språk',

  'theme.label': 'Tema',
  'theme.darkMode': 'Mörkt läge',
  'theme.foreground': 'Förgrund',
  'theme.reset': 'Återställ',
  'theme.lowContrast': 'Texten är svårläst i den här färgen.',

  'images.label': 'Bilder',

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
  'onboarding.followNothingBefore':
    'Du följer inga organisationer ännu — hitta några på',
  'onboarding.followNothingLink': 'söksidan',
  'onboarding.followNothingAfter': 'så visas deras evenemang här',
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
  // compose
  'compose.add': 'Lägg till ett evenemang',
  'compose.body': 'Publiceras på ditt eget konto och listas på {brand} direkt.',
  'compose.name': 'Titel',
  'compose.namePlaceholder': 'Vad händer?',
  'compose.description': 'Beskrivning',
  'compose.descriptionPlaceholder':
    'Vilka spelar, vad man kan vänta sig, hur man kommer in.',
  'compose.location': 'Plats',
  'compose.locationPlaceholder': 'Lokal, stad',
  'compose.findPlace': 'Hitta',
  'compose.placeOptions': 'Välj rätt adress',
  'compose.placePinned': 'Nålad på {address} ({lat}, {lng})',
  'compose.placeNotFound':
    'Ingen adress hittades. Prova att lägga till stad eller land.',
  'compose.placeFailed':
    'Adressökningen är inte tillgänglig just nu. Evenemanget kan publiceras ändå.',
  'compose.startsAt': 'Börjar',
  'compose.endsAt': 'Slutar',
  'compose.endWithoutStart': 'Lägg till en starttid före sluttiden.',
  'compose.endBeforeStart': 'Sluttiden måste vara efter starttiden.',
  'compose.tags': 'Taggar',
  'compose.tagsPlaceholder': 'Skriv en tagg och tryck på Enter',
  'compose.removeTag': 'Ta bort {tag}',
  'compose.cover': 'Bild',
  'compose.imageUnreadable': 'Den filen kunde inte läsas som en bild.',
  'compose.imageTooLarge': 'Den bilden är för stor. Prova en mindre.',
  'compose.tooOld':
    'Det startdatumet ligger för långt tillbaka för att listas här.',
  'compose.failed':
    'Evenemanget kunde inte publiceras. Försök igen, eller logga in på nytt om det fortsätter misslyckas.',
  'compose.publish': 'Publicera',
  'compose.publishing': 'Publicerar…',
  'compose.aboutBefore':
    '{brand} är en avknoppning av {company}, där vi bygger infrastruktur för konstorganisationer och konstnärer. Den här evenemangslistan är en gratistjänst, men med',
  'compose.aboutLink': '{company}-appen',
  'compose.aboutAfter':
    'publiceras alla dina evenemang här automatiskt, tillsammans med ditt arkiv, din webbplats och din interna kalender',

  'eventMenu.label': 'Alternativ för {name}',
  'eventMenu.delete': 'Ta bort evenemang',
  'eventMenu.confirmTitle': 'Ta bort det här evenemanget?',
  'eventMenu.confirmBody':
    'Det tar bort {name} från ditt konto och från alla listningar. Det går inte att ångra.',
  'eventMenu.confirm': 'Ta bort permanent',
  'eventMenu.deleting': 'Tar bort…',
  'eventMenu.deleted': 'Evenemanget är borttaget',
  'eventMenu.deleteFailed':
    'Evenemanget kunde inte tas bort. Försök igen, eller logga in på nytt om det fortsätter misslyckas.',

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

  // ------------------------------------------------------------ curation
  'curation.save': 'Spara',
  'curation.saved': 'Sparad',

  // ------------------------------------------------- map (pin and scope)
  'map.eventsAtLocation': 'Evenemang på den här platsen',
  'map.thisLocationTitle': 'Den här platsen',
  'map.thisLocation': 'den här platsen',
  'map.pinAtLocation': {
    one: '{count} evenemang på {where}',
    other: '{count} evenemang på {where}',
  },
  'map.scope.followed': 'Evenemang från platser du följer.',
  'map.scope.showAll': 'Visa alla evenemang',
  'map.scope.showFollowed': 'Visa bara platser du följer',
  'common.aggregated': {
    one: '{count} evenemang insamlat från det öppna sociala nätet.',
    other: '{count} evenemang insamlade från det öppna sociala nätet.',
  },
  'common.matchesFilters': {
    one: '{label} matchar dessa filter.',
    other: '{label} matchar dessa filter.',
  },
  'map.coverage.noneMatch': 'Inga evenemang matchar dessa filter.',
  'common.indexEmpty': 'Inga evenemang i indexet än — kom tillbaka snart.',
  'map.coverage.noCoordsFiltered': {
    one: 'Det enda matchande evenemanget publicerar inga kartkoordinater.',
    other:
      'Inget av de {count} matchande evenemangen publicerar kartkoordinater.',
  },
  'map.coverage.noCoords': {
    one: 'Det enda evenemanget publicerar inga kartkoordinater.',
    other: 'Inget av de {count} evenemangen publicerar kartkoordinater.',
  },
  'map.coverage.allFiltered': {
    one: 'Det enda matchande evenemanget finns på kartan.',
    other: 'Alla {count} matchande evenemang finns på kartan.',
  },
  'map.coverage.all': {
    one: 'Det enda evenemanget finns på kartan.',
    other: 'Alla {count} evenemang finns på kartan.',
  },
  'map.coverage.someFiltered': {
    one: '{count} av {total} matchande evenemang har kartkoordinater.',
    other: '{count} av {total} matchande evenemang har kartkoordinater.',
  },
  'map.coverage.some': {
    one: '{count} av {total} evenemang har kartkoordinater.',
    other: '{count} av {total} evenemang har kartkoordinater.',
  },

  // ------------------------------------------------- activity (counts)
  'activity.emptySignedIn':
    'När personer du följer — eller någon på dina följda platsers evenemang — ska gå eller är intresserade visas det här.',
  'activity.emptySignedOut':
    'När personer ska gå på eller är intresserade av evenemang visas det här.',
  'activity.statusLoading': 'Laddar aktivitet…',
  'activity.statusFailed': 'Aktiviteten kunde inte laddas.',
  'activity.statusLoaded': {
    one: 'Aktivitet laddad, {count} post.',
    other: 'Aktivitet laddad, {count} poster.',
  },

  // ------------------------------------------- filters (radius, cities)
  'filters.radiusOption': 'Inom {radius} km',
  'filters.citiesSearching': 'Söker…',
  'filters.citiesNoMatches': 'Inga träffar.',

  // ------------------------------------------------------- page bodies
  'calendar.or': 'eller',
  'login.continue': 'Fortsätt',

  'event.moreEventsFrom': 'Fler evenemang från {name}',
  'event.allEventsFrom': 'Alla evenemang från {name}',

  'events.lookingForMore': 'Letar efter fler evenemang…',
  'events.noFilterMatches': 'Inga evenemang matchar dessa filter ännu.',

  'home.noUpcoming': 'Inga kommande evenemang än.',
  'home.searchingFeed': 'Söker i ditt flöde…',
  'home.filtering': 'Filtrerar ditt flöde.',
  'home.friendsDegraded':
    'En del av vad dina vänner har för sig kunde inte laddas just nu.',
  'home.friendsHint':
    ' — evenemang som dina Bluesky-vänner ska gå på, eller som de arrangerar, visas också här',
  'home.trySearchBefore': 'Prova samma sökning i',
  'home.buildFeedBefore': 'Spara ett evenemang eller följ en plats från någon',
  'home.buildFeedAfter': 'för att bygga ditt flöde',

  'map.needsLocation':
    'Dela din plats eller välj en stad för att se vad som finns i närheten.',
  'map.orPickCity': 'Eller välj en stad i filtren ovan.',
  'map.findingYou': 'Hittar dig…',
  'map.useMyLocation': 'Använd min plats',

  'news.viewPost': 'visa inlägg',
  'news.emptyWhy': 'När {name} publicerar på Bluesky visas det här.',

  'saved.scopeComplete': 'Alla evenemang du sparat, snarast först.',
  'saved.scopePrefix': 'Dina senast sparade evenemang, snarast först.',
  'saved.emptyWhy':
    'Evenemang försvinner när de är länge sedan, och {brand} indexerar bara repon som hittats.',
  'saved.emptyHowBefore': 'Öppna vilket',
  'saved.emptyHowLink': 'evenemang',
  'saved.emptyHowAfter': 'som helst och tryck Spara för att behålla det här.',

  'signup.blacksky': 'Communitydriven hosting av kollektivet Blacksky.',
  'signup.eurosky': 'Konton som driftas i Europa av Eurosky.',
  'signup.bluesky': 'Bluesky-appens egen kontovärd.',

  'venue.follow': 'Följ',
  'venue.following': 'Följer',
  'venue.followThisVenue': 'Följ den här platsen',
  'venue.followingThisVenue': 'Följer den här platsen',
  'venue.signInToFollow': 'Logga in för att följa den här platsen',
  'venue.yoursManage': 'Det här är din plats — du hanterar den här sidan.',
  'venue.yoursClaim':
    'Det här är ditt konto. Gör anspråk på sidan för att presentera din plats.',
  'venue.editPage': 'Redigera platssida',
  'venue.claimThis': 'Gör anspråk på platsen',
  'venue.claimVenue': 'Gör anspråk',
  'venue.linkMustBeHttp': 'Länken måste vara en http(s)-adress.',
  'venue.saveError': 'Kunde inte spara din platssida. Försök igen.',
  'event.startTime': 'starttid:',
  'event.endTime': 'sluttid:',
  'rsvp.saveError': 'Kunde inte spara din anmälan. Försök igen.',
  'rsvp.loadError': 'Kunde inte ladda din anmälan.',
  // ------------------------------- controls, failures and document head
  'filters.nearMe': 'Nära mig',
  'filters.anywhere': 'Överallt',
  'rsvp.rsvp': 'Anmälan',
  'rsvp.going': 'Jag kommer',
  'rsvp.interested': 'Intresserad',
  'rsvp.notGoing': 'Kan inte',
  'curation.saveError':
    'Kunde inte uppdatera dina sparade evenemang. Försök igen.',
  'location.unavailable': 'Plats är inte tillgänglig i den här webbläsaren.',
  'location.denied':
    'Kunde inte hämta din plats — kontrollera webbläsarens behörigheter.',
  'meta.tagline': 'evenemang över det öppna sociala nätet',
  'meta.description':
    'Upptäck, sök och följ evenemang som publiceras på AT Protocol.',
  'eventStatus.cancelled': 'inställt',
  'eventStatus.postponed': 'uppskjutet',
  'eventStatus.planned': 'planerat',
  'eventStatus.rescheduled': 'ombokat',
} satisfies LocaleCatalog
