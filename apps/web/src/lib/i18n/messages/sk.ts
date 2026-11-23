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
// only for a fractional count, which nothing in this app produces today — it
// is filled in correctly anyway, because the day something divides a count the
// wrong case would appear with nothing in the type system to catch it.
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
  'nav.add': 'Pridať',
  'nav.activity': 'Aktivita',
  'nav.primary': 'Hlavná navigácia',
  'header.accountMenu': '{label}, menu účtu',

  'language.label': 'Jazyk',

  'theme.label': 'Téma',
  'theme.darkMode': 'Tmavý režim',
  'theme.foreground': 'Popredie',
  'theme.reset': 'Obnoviť',
  'theme.lowContrast': 'Text sa v tejto farbe ťažko číta.',

  'images.label': 'Obrázky',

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

  'event.breadcrumb': 'Podujatia',
  'event.lineup': 'Účinkujúci',
  'event.moreFromAccount':
    'Žiadne ďalšie nadchádzajúce podujatia z tohto účtu.',
  'event.loadError': 'Podujatia sa teraz nepodarilo načítať.',
  // Genitive: "od" and "z" both govern it in the two sentences that
  // interpolate this.
  'event.thisAccount': 'tohto účtu',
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
  'onboarding.followNothingBefore':
    'Ešte nesleduješ žiadne organizácie — nájdi si nejaké na',
  'onboarding.followNothingLink': 'stránke hľadania',
  'onboarding.followNothingAfter': 'a ich podujatia sa zobrazia tu',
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
  // compose
  'compose.add': 'Pridať podujatie',
  'compose.body':
    'Zverejní sa v tvojom vlastnom účte a hneď sa objaví na {brand}.',
  'compose.name': 'Názov',
  'compose.namePlaceholder': 'Čo sa chystá?',
  'compose.description': 'Popis',
  'compose.descriptionPlaceholder': 'Kto hrá, čo očakávať, ako sa dostať dnu.',
  'compose.location': 'Miesto',
  'compose.locationPlaceholder': 'Klub, mesto',
  'compose.findPlace': 'Nájsť',
  'compose.placeOptions': 'Vyber správnu adresu',
  'compose.placePinned': 'Pripnuté na {address} ({lat}, {lng})',
  'compose.placeNotFound': 'Adresa sa nenašla. Skús pridať mesto alebo štát.',
  'compose.placeFailed':
    'Vyhľadávanie adries je momentálne nedostupné. Podujatie sa dá zverejniť aj bez neho.',
  'compose.startsAt': 'Začiatok',
  'compose.endsAt': 'Koniec',
  'compose.endWithoutStart': 'Najprv pridaj čas začiatku, potom čas konca.',
  'compose.endBeforeStart': 'Čas konca musí byť po čase začiatku.',
  'compose.tags': 'Značky',
  'compose.tagsPlaceholder': 'Napíš značku a stlač Enter',
  'compose.removeTag': 'Odstrániť {tag}',
  'compose.cover': 'Obrázok',
  'compose.imageUnreadable': 'Tento súbor sa nepodarilo načítať ako obrázok.',
  'compose.imageTooLarge': 'Tento obrázok je príliš veľký. Skús menší.',
  'compose.tooOld':
    'Tento dátum začiatku je príliš dávno na to, aby sa tu dal uviesť.',
  'compose.failed':
    'Podujatie sa nepodarilo zverejniť. Skús to znova, alebo sa znova prihlás, ak to stále zlyháva.',
  'compose.publish': 'Zverejniť',
  'compose.publishing': 'Zverejňuje sa…',

  'eventMenu.label': 'Možnosti pre {name}',
  'eventMenu.delete': 'Odstrániť podujatie',
  'eventMenu.confirmTitle': 'Odstrániť toto podujatie?',
  'eventMenu.confirmBody':
    'Týmto sa {name} odstráni z tvojho konta a zo všetkých zoznamov. Nedá sa to vrátiť.',
  'eventMenu.confirm': 'Odstrániť natrvalo',
  'eventMenu.deleting': 'Odstraňuje sa…',
  'eventMenu.deleted': 'Podujatie odstránené',
  'eventMenu.deleteFailed':
    'Podujatie sa nepodarilo odstrániť. Skús to znova, alebo sa znova prihlás, ak to stále zlyháva.',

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
  // The verb agrees with "načítanie", not with `{what}`, whose number
  // varies — "Načítava sa podujatia" was singular against a plural noun.
  'skeleton.loading': 'Prebieha načítanie: {what}',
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

  // ------------------------------------------------------------ curation
  'curation.save': 'Uložiť',
  'curation.saved': 'Uložené',

  // ------------------------------------------------- map (pin and scope)
  'map.eventsAtLocation': 'Podujatia na tomto mieste',
  'map.thisLocationTitle': 'Toto miesto',
  // Locative, because map.pinAtLocation interpolates it after "na".
  'map.thisLocation': 'tomto mieste',
  'map.pinAtLocation': {
    one: '{count} podujatie na {where}',
    few: '{count} podujatia na {where}',
    many: '{count} podujatia na {where}',
    other: '{count} podujatí na {where}',
  },
  'map.scope.followed': 'Podujatia z miest, ktoré sleduješ.',
  'common.aggregated': {
    one: '{count} podujatie zhromaždené z otvoreného sociálneho webu.',
    few: '{count} podujatia zhromaždené z otvoreného sociálneho webu.',
    many: '{count} podujatia zhromaždené z otvoreného sociálneho webu.',
    other: '{count} podujatí zhromaždených z otvoreného sociálneho webu.',
  },
  'common.matchesFilters': {
    one: '{label} vyhovuje týmto filtrom.',
    few: '{label} vyhovujú týmto filtrom.',
    many: '{label} vyhovujú týmto filtrom.',
    other: '{label} vyhovuje týmto filtrom.',
  },
  'map.coverage.noneMatch': 'Týmto filtrom nevyhovujú žiadne podujatia.',
  'common.indexEmpty':
    'V indexe ešte nie sú žiadne podujatia — pozri sa neskôr.',
  'map.coverage.noCoordsFiltered': {
    one: 'Jediné vyhovujúce podujatie nezverejňuje súradnice na mape.',
    few: 'Ani jedno z {count} vyhovujúcich podujatí nezverejňuje súradnice na mape.',
    many: 'Ani jedno z {count} vyhovujúcich podujatí nezverejňuje súradnice na mape.',
    other:
      'Ani jedno z {count} vyhovujúcich podujatí nezverejňuje súradnice na mape.',
  },
  'map.coverage.noCoords': {
    one: 'Jediné podujatie nezverejňuje súradnice na mape.',
    few: 'Ani jedno z {count} podujatí nezverejňuje súradnice na mape.',
    many: 'Ani jedno z {count} podujatí nezverejňuje súradnice na mape.',
    other: 'Ani jedno z {count} podujatí nezverejňuje súradnice na mape.',
  },
  'map.coverage.allFiltered': {
    one: 'Jediné vyhovujúce podujatie je na mape.',
    few: 'Všetky {count} vyhovujúce podujatia sú na mape.',
    many: 'Všetky {count} vyhovujúce podujatia sú na mape.',
    other: 'Všetkých {count} vyhovujúcich podujatí je na mape.',
  },
  'map.coverage.all': {
    one: 'Jediné podujatie je na mape.',
    few: 'Všetky {count} podujatia sú na mape.',
    many: 'Všetky {count} podujatia sú na mape.',
    other: 'Všetkých {count} podujatí je na mape.',
  },
  'map.coverage.someFiltered': {
    one: '{count} z {total} vyhovujúcich podujatí má súradnice na mape.',
    few: '{count} z {total} vyhovujúcich podujatí majú súradnice na mape.',
    many: '{count} z {total} vyhovujúcich podujatí má súradnice na mape.',
    other: '{count} z {total} vyhovujúcich podujatí má súradnice na mape.',
  },
  'map.coverage.some': {
    one: '{count} z {total} podujatí má súradnice na mape.',
    few: '{count} z {total} podujatí majú súradnice na mape.',
    many: '{count} z {total} podujatí má súradnice na mape.',
    other: '{count} z {total} podujatí má súradnice na mape.',
  },

  // ------------------------------------------------- activity (counts)
  'activity.emptySignedIn':
    'Keď sa ľudia, ktorých sleduješ — alebo ktokoľvek na podujatiach tvojich sledovaných miest — zúčastnia alebo o podujatie prejavia záujem, zobrazí sa to tu.',
  'activity.emptySignedOut':
    'Keď sa ľudia zúčastnia podujatí alebo o ne prejavia záujem, zobrazí sa to tu.',
  'activity.statusLoading': 'Načítava sa aktivita…',
  'activity.statusFailed': 'Aktivitu sa nepodarilo načítať.',
  'activity.statusLoaded': {
    one: 'Aktivita načítaná, {count} položka.',
    few: 'Aktivita načítaná, {count} položky.',
    many: 'Aktivita načítaná, {count} položky.',
    other: 'Aktivita načítaná, {count} položiek.',
  },

  // ------------------------------------------- filters (radius, cities)
  'filters.radiusOption': 'Do {radius} km',
  'filters.citiesSearching': 'Hľadá sa…',
  'filters.citiesNoMatches': 'Žiadne výsledky.',

  // ------------------------------------------------------- page bodies
  'calendar.or': 'alebo',
  'login.continue': 'Pokračovať',

  'event.moreEventsFrom': 'Ďalšie podujatia od {name}',
  'event.allEventsFrom': 'Všetky podujatia od {name}',

  'events.lookingForMore': 'Hľadajú sa ďalšie podujatia…',
  'events.noFilterMatches': 'Týmto filtrom zatiaľ nevyhovujú žiadne podujatia.',

  'home.noUpcoming': 'Zatiaľ žiadne pripravované podujatia.',
  'home.searchingFeed': 'Prehľadáva sa tvoj kanál…',
  'home.filtering': 'Filtruje sa tvoj kanál.',
  'home.friendsDegraded':
    'Časť toho, čo robia tvoji priatelia, sa teraz nepodarilo načítať.',
  'home.friendsHint':
    ' — podujatia, na ktoré idú tvoji priatelia z Bluesky alebo ktoré organizujú, sa zobrazia tiež tu',
  'home.trySearchBefore': 'Vyskúšaj rovnaké hľadanie vo',
  'home.buildFeedBefore':
    'Ulož si podujatie alebo začni sledovať miesto z ktorejkoľvek',
  'home.buildFeedAfter': 'a vytvor si tak svoj kanál',

  'map.needsLocation':
    'Zdieľaj svoju polohu alebo vyber mesto, aby si videl, čo je v okolí.',
  'map.orPickCity': 'Alebo vyber mesto vo filtroch vyššie.',
  'map.findingYou': 'Hľadáme ťa…',
  'map.useMyLocation': 'Použiť moju polohu',

  'news.viewPost': 'zobraziť príspevok',
  'news.emptyWhy': 'Keď {name} zverejní príspevok na Bluesky, objaví sa tu.',

  'saved.scopeComplete':
    'Všetky podujatia, ktoré si uložil, najbližšie najprv.',
  'saved.scopePrefix': 'Tvoje naposledy uložené podujatia, najbližšie najprv.',
  'saved.emptyWhy':
    'Podujatia vypadnú, keď sú už dávno za nami, a {brand} indexuje len repozitáre, ktoré objavil.',
  'saved.emptyHowBefore': 'Otvor ktorúkoľvek',
  'saved.emptyHowLink': 'podujatie',
  'saved.emptyHowAfter': 'a ťuknutím na Uložiť si ho tu ponechaj.',

  'signup.blacksky': 'Hosting spravovaný komunitou kolektívu Blacksky.',
  'signup.eurosky': 'Účty hostované v Európe spoločnosťou Eurosky.',
  'signup.bluesky': 'Vlastný host účtov aplikácie Bluesky.',

  'venue.follow': 'Sledovať',
  'venue.following': 'Sleduješ',
  'venue.followThisVenue': 'Sledovať toto miesto',
  'venue.followingThisVenue': 'Sleduješ toto miesto',
  'venue.signInToFollow': 'Prihlás sa, aby si mohol sledovať toto miesto',
  'venue.yoursManage': 'Toto je tvoje miesto — túto stránku spravuješ ty.',
  'venue.yoursClaim':
    'Toto je tvoj účet. Prihlás sa k tejto stránke a predstav svoje miesto.',
  'venue.editPage': 'Upraviť stránku miesta',
  'venue.claimThis': 'Prihlásiť sa k tomuto miestu',
  'venue.claimVenue': 'Prihlásiť sa k miestu',
  'venue.linkMustBeHttp': 'Odkaz musí byť adresa http(s).',
  'venue.saveError':
    'Stránku tvojho miesta sa nepodarilo uložiť. Skús to znova.',
  'event.startTime': 'začiatok:',
  'event.endTime': 'koniec:',
  'rsvp.saveError': 'Tvoju účasť sa nepodarilo uložiť. Skús to znova.',
  'rsvp.loadError': 'Tvoju účasť sa nepodarilo načítať.',
  // ------------------------------- controls, failures and document head
  'filters.nearMe': 'V mojom okolí',
  'filters.anywhere': 'Kdekoľvek',
  'rsvp.rsvp': 'Účasť',
  'rsvp.going': 'Idem',
  'rsvp.interested': 'Zaujíma ma',
  'rsvp.notGoing': 'Nemôžem',
  'curation.saveError':
    'Tvoje uložené podujatia sa nepodarilo aktualizovať. Skús to znova.',
  'location.unavailable': 'Poloha nie je v tomto prehliadači dostupná.',
  'location.denied':
    'Tvoju polohu sa nepodarilo zistiť — skontroluj povolenia prehliadača.',
  'meta.tagline': 'podujatia v otvorenom sociálnom webe',
  'meta.description':
    'Objavuj, hľadaj a sleduj podujatia zverejnené na AT Protocol.',
  'eventStatus.cancelled': 'zrušené',
  'eventStatus.postponed': 'odložené',
  'eventStatus.planned': 'plánované',
  'eventStatus.rescheduled': 'presunuté',
} satisfies LocaleCatalog
