// Slovak (VEN-1096). See sv.ts for what `satisfies LocaleCatalog` enforces.
//
// This is the catalog the plural machinery exists for. Slovak distinguishes
// four CLDR categories where the other four languages here distinguish two:
//
//   one   n = 1              1 podujatie
//   few   n = 2–4            3 podujatia
//   many  non-integer n      1,5 podujatia
//   other everything else    0 and 5+ → 5 podujatí
//
// So every count-varying entry below spells out all four. `many` is reachable
// only for a fractional count, which no counter in this app produces today —
// it is filled in correctly anyway rather than aliased to `other`, because the
// day something does divide a count (an average, a rating) the wrong case
// would appear with nothing in the type system to catch it.
//
// "Podujatie" rather than "udalosť" for an event: the latter is an occurrence
// in general, where this app lists things people attend. Informal "ty"
// throughout, matching the English register.
import type { LocaleCatalog } from './catalog'

export const sk = {
  'common.tryAgain': 'Skús to znova',
  'common.retry': 'Skúsiť znova',
  'common.refreshToTryAgain': 'Obnov stránku a skús to znova.',
  'common.signIn': 'Prihlásiť sa',
  'common.signOut': 'Odhlásiť sa',
  'common.clear': 'Vymazať',
  'common.cancel': 'Zrušiť',
  'common.close': 'Zavrieť',
  'common.notNow': 'Teraz nie',
  'common.readMore': 'Čítať viac',
  'common.showMore': 'zobraziť viac',
  'common.getStarted': 'Začať',
  'common.clearLocation': 'Vymazať polohu',

  'error.title': 'Niečo sa pokazilo',
  'error.body': 'Túto stránku sa nepodarilo načítať. Skús to znova.',
  'footer.tagline':
    '{brand} spája kultúrne podujatia prostredníctvom decentralizovaného AT Protocolu.',
  'footer.builtBy': 'Vytvorené, spravované a podporované spoločnosťou Venue',

  'nav.forYou': 'Pre teba',
  'nav.saved': 'Uložené',
  'nav.map': 'Mapa',
  'nav.search': 'Hľadať',
  'nav.activity': 'Aktivita',
  'nav.primary': 'Hlavná navigácia',
  'header.accountMenu': '{label}, menu účtu',

  'language.label': 'Jazyk',

  'theme.label': 'Téma',
  'theme.darkMode': 'Tmavý režim',
  'theme.foreground': 'Popredie',
  'theme.reset': 'Obnoviť',
  'theme.lowContrast': 'Text sa v tejto farbe ťažko číta.',

  'smash.mode': 'Režim rozbíjania',
  'smash.stop': 'Prestať rozbíjať',

  'home.feedError': 'Tvoj feed sa teraz nepodarilo načítať.',
  'home.seeAllEvents': 'Zobraziť všetky podujatia',
  'home.noFilterMatches':
    'Žiadne podujatia v tvojom feede nevyhovujú týmto filtrom.',
  'home.allEvents': 'všetky podujatia',
  'home.nothingHereYet': 'Tu ešte nič nie je.',
  'home.eventPage': 'stránka podujatia',
  'home.heroTitle': 'Nájdi a zdieľaj podujatia so svojimi priateľmi.',
  'home.heroBody':
    'Prihlás sa existujúcim účtom Bluesky, Venue alebo iným ATproto účtom, alebo si vytvor nový účet pre prispôsobené feedy, odbery kalendára a pripomienky podujatí.',
  'home.scopeFollowing': 'Sledované',
  'home.scopeFriends': 'Priatelia',
  'home.filterMatches': {
    one: '{count} podujatie v tvojom feede vyhovuje týmto filtrom.',
    few: '{count} podujatia v tvojom feede vyhovujú týmto filtrom.',
    many: '{count} podujatia v tvojom feede vyhovuje týmto filtrom.',
    other: '{count} podujatí v tvojom feede vyhovuje týmto filtrom.',
  },

  'events.feedError': 'Feed sa teraz nepodarilo načítať.',
  'events.matchCount': {
    one: '{count} podujatie vyhovuje týmto filtrom.',
    few: '{count} podujatia vyhovujú týmto filtrom.',
    many: '{count} podujatia vyhovuje týmto filtrom.',
    other: '{count} podujatí vyhovuje týmto filtrom.',
  },

  'event.breadcrumb': 'Podujatia',
  'event.lineup': 'Účinkujúci',
  'event.moreFromAccount':
    'Žiadne ďalšie nadchádzajúce podujatia z tohto účtu.',
  'event.loadError': 'Podujatia sa teraz nepodarilo načítať.',
  'event.thisAccount': 'tento účet',
  'event.loadMoreError': 'Nepodarilo sa načítať ďalšie podujatia.',

  'saved.title': 'Uložené',
  'saved.loadError': 'Tvoje uložené podujatia sa teraz nepodarilo načítať.',
  'saved.signInPrompt': 'Prihlás sa, aby si videl podujatia, ktoré si uložil.',
  'saved.signInBody':
    'Uloženie podujatia zapíše záložku do tvojho vlastného atproto repozitára, takže tvoj zoznam putuje s tvojím účtom.',
  'saved.empty': 'Ešte nič uložené.',
  'saved.truncated':
    'Tvoj zoznam záložiek je dlhší, než {brand} prečíta naraz, takže niektoré uložené podujatia môžu chýbať.',
  'saved.unavailable': {
    one: '{count} uložené podujatie nie je v indexe {brand}.',
    few: '{count} uložené podujatia nie sú v indexe {brand}.',
    many: '{count} uloženého podujatia nie je v indexe {brand}.',
    other: '{count} uložených podujatí nie je v indexe {brand}.',
  },

  'activity.title': 'Aktivita',
  'activity.loadError': 'Aktivitu sa teraz nepodarilo načítať.',
  'activity.empty': 'Zatiaľ žiadna aktivita.',
  'activity.feedLabel': 'Feed aktivity',
  'activity.columnTitle': 'Feed aktivity',

  'map.title': 'Mapa',
  'map.loadError': 'Mapu sa teraz nepodarilo načítať.',
  'map.shareLocation': 'Zdieľaj svoju polohu, aby si videl podujatia v okolí',
  'map.loading': 'Načítava sa mapa…',
  'map.openInMaps': '{label} — otvoriť v mapách',
  'map.linkLabel': '[ mapa ]',
  'map.pinEvents': {
    one: '{count} podujatie',
    few: '{count} podujatia',
    many: '{count} podujatia',
    other: '{count} podujatí',
  },

  'login.title': 'Prihlásiť sa',
  'login.body':
    'Použi svoj Bluesky alebo AT Protocol handle. Presmerujeme ťa na hostiteľa tvojho účtu, aby si prihlásenie schválil.',
  'login.handlePlaceholder': 'handle.bsky.social',
  'login.redirecting': 'Presmerovanie…',
  'login.newToNetwork': 'Si nový v sieti?',
  'login.newToNetworkBody':
    'Vytvor si bezplatný účet u jedného z týchto hostiteľov a potom sa tu prihlás svojím novým handle.',
  'login.matchingAccounts': 'Zodpovedajúce účty',
  'login.error.invalidHandle':
    'Toto nevyzerá ako platný handle. Vyskúšaj handle.bsky.social.',
  'login.error.unresolvedHandle':
    'Tento handle sa nepodarilo nájsť. Skontroluj pravopis a skús to znova.',
  'login.error.unavailable':
    'Prihlásenie teraz nie je dostupné. Nie je to problém s tvojím handle — skús to prosím o chvíľu znova.',
  'login.error.hostFailed':
    'Nepodarilo sa začať prihlásenie u hostiteľa tvojho účtu. Ak je to, čo si zadal, správne, problém je na strane tvojho hostiteľa a môže byť dočasný.',
  'login.error.cancelled':
    'Prihlásenie bolo zrušené alebo zlyhalo. Skús to prosím znova.',

  'welcome.title': 'Vitaj v {brand}',
  'welcome.subtitle':
    'Podujatia z celého otvoreného sociálneho webu. Pár volieb tu a feed začne tam, kde si.',
  'welcome.degraded':
    'Niektoré možnosti nastavenia sa teraz nepodarilo načítať.',
  'welcome.haveAccount': 'Máš účet Bluesky alebo AT Protocol?',
  'welcome.signInBody':
    'Prihlás sa, aby sa tvoje voľby uložili k tvojmu účtu a mohol si sledovať organizátorov — vrátiš sa hneď sem.',
  'welcome.stepLocationTitle': 'Kde si?',
  'welcome.stepLocationHint': 'Filtruje feed na podujatia v tvojom okolí.',
  'welcome.nearMe': 'V mojom okolí',
  'welcome.startingAround': 'Začíname v okolí {city}.',
  'welcome.yourLocation': 'tvojej polohy',
  'welcome.stepPacksTitle': 'Štartovacie balíčky',
  'welcome.stepPacksHint':
    'Sleduj kurátorovaný balíček organizátorov jedným ťuknutím.',
  'welcome.signInToFollow':
    'aby si mohol sledovať organizátorov — tvoje sledovania žijú v tvojom vlastnom AT Protocol repozitári.',
  'welcome.noPacks':
    'Zatiaľ žiadne kurátorované balíčky — index sa stále plní.',
  'welcome.showMeEvents': 'Zobraz mi podujatia',
  'welcome.changeableLater': 'Všetko tu sa dá neskôr zmeniť z feedu.',
  'welcome.followAll': 'Sledovať všetkých ({count})',
  'welcome.following': 'Sledované',
  'welcome.followedSome': 'Sledovaných {followed} z {total}',
  'welcome.followError':
    'Tento balíček sa nepodarilo sledovať — skús to znova.',
  'welcome.droppedVenues': {
    one: '{count} z týchto organizátorov už nie je v indexe a bol preskočený.',
    few: '{count} z týchto organizátorov už nie sú v indexe a boli preskočení.',
    many: '{count} z týchto organizátorov už nie je v indexe a bol preskočený.',
    other:
      '{count} z týchto organizátorov už nie je v indexe a boli preskočení.',
  },
  'welcome.venueEvents': {
    one: '{count} podujatie',
    few: '{count} podujatia',
    many: '{count} podujatia',
    other: '{count} podujatí',
  },

  'venue.allEvents': 'Všetky podujatia',
  'venue.noEvents': 'Od tohto organizátora teraz nie sú žiadne podujatia.',
  'venue.page': 'Stránka organizátora',
  'venue.verified': '{name} je overený organizátor',
  'venue.followAction': 'Sledovať {subject}',
  'venue.unfollowAction': 'Prestať sledovať {subject}',
  'venue.followError':
    'Nepodarilo sa aktualizovať sledovaných organizátorov. Skús to znova.',
  'venue.nameLabel': 'Názov organizátora',
  'venue.namePlaceholder': 'Ako sa organizátor predstavuje',
  'venue.aboutLabel': 'O nás',
  'venue.aboutPlaceholder': 'Krátke predstavenie',
  'venue.linkLabel': 'Odkaz',
  'venue.linkPlaceholder': 'https://…',
  'venue.claimEmpty': 'Pridaj názov, popis alebo odkaz.',

  'news.title': 'Novinky',
  'news.loadError': 'Novinky sa teraz nepodarilo načítať.',
  'news.loading': 'Načítavajú sa novinky…',
  'news.empty': 'Zatiaľ žiadne príspevky.',
  'news.viewOnBluesky': '— zobraziť príspevok na Bluesky',

  'filters.searchPlaceholder': 'Hľadaj podujatia, umelcov, miesta…',
  'filters.clearSearch': 'Vymazať hľadanie',
  'filters.removeFilter': 'Odstrániť filter {kind} {value}',
  'filters.showingWithin': 'Zobrazujú sa podujatia do {radius} km od {place}.',
  'filters.yourLocation': 'tvojej polohy',
  'filters.radiusLabel': 'Okruh hľadania: {radius} km',
  'filters.locationLabel': 'Poloha: {label}',
  'filters.citiesPlaceholder': 'Hľadaj mestá…',
  'filters.citiesError': 'Mestá sa nepodarilo vyhľadať — skús to znova.',
  'filters.kind.tag': 'značka',
  'filters.kind.artist': 'umelec',
  'filters.kind.location': 'poloha',
  'filters.kind.mode': 'režim',

  'discovery.followSuggestions': 'Návrhy na sledovanie',
  'discovery.followSuggestionsLabel': 'Návrhy na sledovanie',
  'discovery.seeAllSuggestions': 'zobraziť všetky návrhy',
  'discovery.topics': 'Žánre, umelecké formy a témy',
  'discovery.topicsLabel': 'Žánre, umelecké formy a témy',
  'discovery.signInToCurate': 'Prihlás sa a vytvor si vlastný feed',
  'discovery.savedLoadError': 'Nepodarilo sa načítať tvoje uložené podujatia.',

  'onboarding.newHere': 'Si tu nový?',
  'onboarding.nudge':
    'Vyber si mesto a štartovací balíček organizátorov, ktorých chceš sledovať.',
  'onboarding.dismiss': 'Zavrieť uvítanie',
  'onboarding.yourInterests': 'Tvoje záujmy:',
  'pack.most-active.title': 'Najaktívnejší organizátori',
  'pack.most-active.description':
    'Najaktívnejší vydavatelia podujatí v sieti práve teraz.',
  'pack.music.title': 'Hudba a živý zvuk',
  'pack.music.description':
    'Koncerty, klubové noci a miesta, kde je zvuk na prvom mieste.',
  'pack.art.title': 'Umenie a výstavy',
  'pack.art.description':
    'Galérie, vernisáže a projekcie, pre ktoré sa vyplatí vyjsť z domu.',
  'pack.workshops.title': 'Workshopy a kurzy',
  'pack.workshops.description':
    'Nauč sa niečo — kurzy, lekcie a praktické stretnutia.',
  'pack.community.title': 'Komunita a wellness',
  'pack.community.description':
    'Stretnutia, pohyb a zhromaždenia, ktoré udržiavajú scénu živú.',

  'rsvp.label': 'Účasť: {status}',
  'rsvp.clear': 'Vymazať účasť',
  'rsvp.signIn': 'Prihlás sa a potvrď účasť',

  'calendar.addToYour': 'Pridaj do svojho ',
  'calendar.addTheseToYour': 'Pridaj tieto podujatia do svojho ',
  'calendar.ical': 'iCal',
  'calendar.googleCalendar': 'Google Kalendár',
  'calendar.rss': 'RSS',
  'calendar.rssReader': 'RSS čítačky',

  'location.title': 'Nájdi podujatia vo svojom okolí',
  'location.body':
    'Najlepšie to funguje, ak zdieľaš svoju polohu. Údaje o polohe sa nezdieľajú mimo tvojho prehliadača a používajú sa len na hľadanie podujatí v okolí. Neuchovávame ich na našich serveroch a prístup k nim má len tvoj prehliadač.',
  'location.permissionNote': 'Tvoj prehliadač sa ďalej spýta na povolenie.',
  'location.waiting': 'Čaká sa na tvoj prehliadač…',
  'location.share': 'Zdieľať moju polohu',
  'publisher.listedBy': 'Podujatie uviedol',
  'publisher.via': 'cez',

  'when.today': 'Dnes',
  'when.thisWeek': 'Tento týždeň',
  'when.upcoming': 'Nadchádzajúce',
  'when.earlier': 'Skôr',
  'when.dateTbc': 'Dátum bude doplnený',

  'timeAgo.justNow': 'práve teraz',
  'timeAgo.min': {
    one: 'pred {count} minútou',
    few: 'pred {count} minútami',
    many: 'pred {count} minúty',
    other: 'pred {count} minútami',
  },
  'timeAgo.hour': {
    one: 'pred {count} hodinou',
    few: 'pred {count} hodinami',
    many: 'pred {count} hodiny',
    other: 'pred {count} hodinami',
  },
  'timeAgo.day': {
    one: 'pred {count} dňom',
    few: 'pred {count} dňami',
    many: 'pred {count} dňa',
    other: 'pred {count} dňami',
  },
  'timeAgo.week': {
    one: 'pred {count} týždňom',
    few: 'pred {count} týždňami',
    many: 'pred {count} týždňa',
    other: 'pred {count} týždňami',
  },
  'timeAgo.month': {
    one: 'pred {count} mesiacom',
    few: 'pred {count} mesiacmi',
    many: 'pred {count} mesiaca',
    other: 'pred {count} mesiacmi',
  },
  'timeAgo.year': {
    one: 'pred {count} rokom',
    few: 'pred {count} rokmi',
    many: 'pred {count} roka',
    other: 'pred {count} rokmi',
  },

  'activityLine.someone': 'Niekto',
  'activityLine.solo.going': '{who} sa zúčastní…',
  'activityLine.solo.interested': '{who} má záujem…',
  'activityLine.solo.posted': '{who} napísal…',
  'activityLine.count.going': {
    one: '{count} sa zúčastní',
    few: '{count} sa zúčastnia',
    many: '{count} sa zúčastní',
    other: '{count} sa zúčastní',
  },
  'activityLine.count.interested': {
    one: '{count} má záujem',
    few: '{count} majú záujem',
    many: '{count} má záujem',
    other: '{count} má záujem',
  },
  'activityLine.count.posted': {
    one: '{count} napísal',
    few: '{count} napísali',
    many: '{count} napísalo',
    other: '{count} napísalo',
  },

  'skeleton.signIn': 'prihlásenie',
  'skeleton.loading': 'Načítava sa {what}',
  'skeleton.events': 'podujatia',
  'skeleton.savedEvents': 'tvoje uložené podujatia',
  'skeleton.feed': 'tvoj feed',
  'skeleton.activity': 'aktivita',
  'skeleton.followSuggestions': 'návrhy na sledovanie',
  'skeleton.topics': 'témy',
  'skeleton.map': 'mapa',
  'skeleton.event': 'podujatie',
  'skeleton.venue': 'organizátor',
  'skeleton.page': 'stránka',
  'skeleton.onboarding': 'úvod',
} satisfies LocaleCatalog
