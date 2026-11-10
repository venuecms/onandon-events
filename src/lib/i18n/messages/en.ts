// The English catalog, and the source of truth for the whole i18n layer
// (VEN-1096): `MessageKey` is `keyof typeof en`, and every other catalog is
// typed as "exactly these keys, with a plural object wherever this one has a
// plural object". So a key added here is a type error in sv/de/es/sk until it
// is translated, a key removed here is an error in each of them until it is
// dropped, and a string that quietly becomes count-varying cannot leave four
// languages behind on the singular.
//
// Flat dotted keys rather than nested objects: the placeholder types read the
// message literal out of `(typeof en)[K]`, which one level of indexing gives
// for free, and a dotted key greps as one token — `grep "'home.heroTitle'"`
// finds the catalog entry and its call site together.
//
// Copy is carried over verbatim from the components it came out of, typographic
// punctuation included (’ not ', — not --). The migration's job was to move
// these strings, not to re-edit them.
//
// `as const` is what preserves the string literals the placeholder types are
// derived from; `satisfies` without it would widen every value to `string` and
// silently turn `translate`'s params into `Record<never, …>`.
export const en = {
  // ---------------------------------------------------------------- common
  // Copy that appears on more than one surface. A string used once lives with
  // its surface instead, so the shared set stays small enough that reusing an
  // entry is a real decision rather than a coincidence of wording.
  'common.tryAgain': 'Try again',
  'common.retry': 'Retry',
  'common.refreshToTryAgain': 'Refresh to try again.',
  'common.signIn': 'Sign in',
  'common.signOut': 'Sign out',
  'common.clear': 'Clear',
  'common.cancel': 'Cancel',
  'common.close': 'Close',
  'common.notNow': 'Not now',
  'common.readMore': 'Read more',
  'common.showMore': 'show more',
  'common.getStarted': 'Get started',
  'common.clearLocation': 'Clear location',

  // ----------------------------------------------------------- root shell
  'error.title': 'Something went wrong',
  'error.body': 'This page could not be loaded. Please try again.',
  'footer.tagline':
    '{brand} pulls together culture events via the decentralized AT Protocol.',
  'footer.builtBy': 'Built, maintained, and supported by Venue',

  // ------------------------------------------------------------------- nav
  // The tab labels, shared by the header row and the bottom bar — which is the
  // invariant nav/items.ts exists to hold, so both read the same key.
  'nav.forYou': 'For You',
  'nav.saved': 'Saved',
  'nav.map': 'Map',
  'nav.search': 'Search',
  'nav.activity': 'Activity',
  'nav.primary': 'Primary',
  'header.accountMenu': '{label}, account menu',

  // ------------------------------------------------------------ language
  'language.label': 'Language',

  // --------------------------------------------------------------- theme
  'theme.label': 'Theme',
  'theme.darkMode': 'Dark mode',
  'theme.foreground': 'Foreground',
  'theme.reset': 'Reset',
  'theme.lowContrast': 'Text is hard to read in this colour.',

  // --------------------------------------------------------------- smash
  'smash.mode': 'Smash mode',
  'smash.stop': 'Stop smashing',

  // --------------------------------------------------- home (For You feed)
  'home.feedError': 'Your feed couldn’t be loaded right now.',
  'home.seeAllEvents': 'See all events',
  'home.noFilterMatches': 'No events in your feed match these filters.',
  'home.allEvents': 'all events',
  'home.nothingHereYet': 'Nothing here yet.',
  'home.eventPage': 'event page',
  'home.heroTitle': 'Find and share events with your friends.',
  'home.heroBody':
    'Login with an existing Bluesky, Venue or other ATproto account or create a new account for tailored feeds, calendar subscriptions and event reminders.',
  'home.scopeFollowing': 'Following',
  'home.scopeFriends': 'Friends',
  // Count-varying because it prints the number: one match reads "1 event …
  // matches", which the plural form gets wrong in every language here.
  'home.filterMatches': {
    one: '{count} event in your feed matches these filters.',
    other: '{count} events in your feed match these filters.',
  },

  // ------------------------------------------------------- events listing
  'events.feedError': 'The feed couldn’t be loaded right now.',
  'events.matchCount': {
    one: '{count} event matches these filters.',
    other: '{count} events match these filters.',
  },

  // ---------------------------------------------------------- event page
  'event.breadcrumb': 'Events',
  'event.lineup': 'Lineup',
  'event.moreFromAccount': 'No other upcoming events from this account.',
  'event.loadError': 'Events couldn’t be loaded right now.',
  'event.thisAccount': 'this account',
  'event.loadMoreError': 'Couldn’t load more events.',

  // --------------------------------------------------------------- saved
  'saved.title': 'Saved',
  'saved.loadError': 'Your saved events couldn’t be loaded right now.',
  'saved.signInPrompt': 'Sign in to see the events you’ve saved.',
  'saved.signInBody':
    'Saving an event writes a bookmark to your own atproto repo, so your list travels with your account.',
  'saved.empty': 'Nothing saved yet.',
  'saved.truncated':
    'Your bookmark list is longer than {brand} reads in one go, so some saved events may be missing.',
  'saved.unavailable': {
    one: '{count} saved event isn’t in the {brand} index.',
    other: '{count} saved events aren’t in the {brand} index.',
  },

  // ------------------------------------------------------------ activity
  'activity.title': 'Activity',
  'activity.loadError': 'Activity couldn’t be loaded right now.',
  'activity.empty': 'No activity yet.',
  'activity.feedLabel': 'Activity feed',
  'activity.columnTitle': 'Activity Feed',

  // ----------------------------------------------------------------- map
  'map.title': 'Map',
  'map.loadError': 'The map couldn’t be loaded right now.',
  'map.shareLocation': 'Share your location to see events nearby',
  'map.loading': 'Loading map…',
  'map.openInMaps': '{label} — open in maps',
  'map.linkLabel': '[ map ]',
  'map.pinEvents': {
    one: '{count} event',
    other: '{count} events',
  },

  // --------------------------------------------------------------- login
  'login.title': 'Sign in',
  'login.body':
    'Use your Bluesky or AT Protocol handle. You’ll be sent to your account host to approve the sign-in.',
  'login.handlePlaceholder': 'handle.bsky.social',
  'login.redirecting': 'Redirecting…',
  'login.newToNetwork': 'New to the network?',
  'login.newToNetworkBody':
    'Create a free account with one of these hosts, then sign in here with your new handle.',
  'login.matchingAccounts': 'Matching accounts',
  // The five failure modes of lib/auth/login-errors.ts, keyed by its reasons.
  'login.error.invalidHandle':
    'That does not look like a valid handle. Try handle.bsky.social.',
  'login.error.unresolvedHandle':
    'Could not resolve that handle. Check the spelling and try again.',
  'login.error.unavailable':
    'Sign-in is unavailable right now. This is not a problem with your handle — please try again in a moment.',
  'login.error.hostFailed':
    'Could not start sign-in with your account host. If what you entered is correct, the problem is on your host’s side and may be temporary.',
  'login.error.cancelled': 'Sign-in was cancelled or failed. Please try again.',

  // ------------------------------------------------------------- welcome
  'welcome.title': 'Welcome to {brand}',
  'welcome.subtitle':
    'Events across the open social web. A couple of picks here and the feed starts where you are.',
  'welcome.degraded': 'Some setup options couldn’t be loaded right now.',
  'welcome.haveAccount': 'Have a Bluesky or AT Protocol account?',
  'welcome.signInBody':
    'Sign in to save your picks to your account and follow venues — you’ll come right back here.',
  'welcome.stepLocationTitle': 'Where are you?',
  'welcome.stepLocationHint': 'Filters the feed to events around you.',
  'welcome.nearMe': 'Near me',
  'welcome.startingAround': 'Starting around {city}.',
  'welcome.yourLocation': 'your location',
  'welcome.stepPacksTitle': 'Starter packs',
  'welcome.stepPacksHint': 'Follow a curated bundle of organizers in one tap.',
  'welcome.signInToFollow':
    'to follow venues — your follows live in your own AT Protocol repo.',
  'welcome.noPacks': 'No curated packs yet — the index is still filling up.',
  'welcome.showMeEvents': 'Show me events',
  'welcome.changeableLater':
    'Everything here can be changed later from the feed.',
  'welcome.followAll': 'Follow all ({count})',
  'welcome.following': 'Following',
  'welcome.followedSome': 'Followed {followed} of {total}',
  'welcome.followError': 'Couldn’t follow this pack — try again.',
  'welcome.droppedVenues': {
    one: '{count} of these venues is no longer in the index and was skipped.',
    other:
      '{count} of these venues are no longer in the index and were skipped.',
  },
  'welcome.venueEvents': {
    one: '{count} event',
    other: '{count} events',
  },

  // --------------------------------------------------------- venue page
  'venue.allEvents': 'All events',
  'venue.noEvents': 'No events from this venue right now.',
  'venue.page': 'Venue page',
  'venue.verified': '{name} is a verified venue',
  'venue.followAction': 'Follow {subject}',
  'venue.unfollowAction': 'Unfollow {subject}',
  'venue.followError': 'Could not update your followed venues. Try again.',
  'venue.nameLabel': 'Venue name',
  'venue.namePlaceholder': 'How the venue presents itself',
  'venue.aboutLabel': 'About',
  'venue.aboutPlaceholder': 'A short introduction',
  'venue.linkLabel': 'Link',
  'venue.linkPlaceholder': 'https://…',
  'venue.claimEmpty': 'Add a name, about, or link.',

  // ---------------------------------------------------------------- news
  'news.title': 'News',
  'news.loadError': 'News couldn’t be loaded right now.',
  'news.loading': 'Loading news…',
  'news.empty': 'No posts yet.',
  'news.viewOnBluesky': '— view post on Bluesky',

  // ------------------------------------------------------------- filters
  'filters.searchPlaceholder': 'Search events, artists, places…',
  'filters.clearSearch': 'Clear search',
  'filters.removeFilter': 'Remove {kind} filter {value}',
  'filters.showingWithin': 'Showing events within {radius} km of {place}.',
  'filters.yourLocation': 'your location',
  'filters.radiusLabel': 'Search radius: {radius} km',
  'filters.locationLabel': 'Location: {label}',
  'filters.citiesPlaceholder': 'Search cities…',
  'filters.citiesError': 'Couldn’t search cities — try again.',
  // The filter kinds named by filters.removeFilter, so the accessible name of
  // a chip is translated rather than carrying the raw param name.
  'filters.kind.tag': 'tag',
  'filters.kind.artist': 'artist',
  'filters.kind.location': 'location',
  'filters.kind.mode': 'mode',

  // ---------------------------------------------------------- discovery
  'discovery.followSuggestions': 'Follow Suggestions',
  'discovery.followSuggestionsLabel': 'Follow suggestions',
  'discovery.seeAllSuggestions': 'see all suggestions',
  'discovery.topics': 'Genres, Artforms & Topics',
  'discovery.topicsLabel': 'Genres, artforms and topics',
  'discovery.signInToCurate': 'Sign in to curate your feed',
  'discovery.savedLoadError': 'Could not load your saved events.',

  // --------------------------------------------------------- onboarding
  'onboarding.newHere': 'New here?',
  'onboarding.nudge':
    'Pick your city and a starter pack of organizers to follow.',
  'onboarding.dismiss': 'Dismiss welcome',
  'onboarding.yourInterests': 'Your interests:',
  // Starter packs are editorial copy that reaches the client through a
  // Redis-cached server fn (lib/onboarding/functions.ts), so it must not be
  // translated on the server: one locale's render would be cached and served
  // to every other. The pack's stable `slug` is the key instead, and the card
  // translates it here — which also keeps the cache locale-free.
  'pack.most-active.title': 'Most active organizers',
  'pack.most-active.description':
    'The busiest event publishers on the network right now.',
  'pack.music.title': 'Music & live sound',
  'pack.music.description':
    'Concerts, club nights, and venues that put sound first.',
  'pack.art.title': 'Art & exhibitions',
  'pack.art.description':
    'Galleries, openings, and screenings worth leaving home for.',
  'pack.workshops.title': 'Workshops & classes',
  'pack.workshops.description':
    'Learn something — courses, classes, and hands-on sessions.',
  'pack.community.title': 'Community & wellness',
  'pack.community.description':
    'Meetups, movement, and gatherings that keep a scene alive.',

  // ---------------------------------------------------------------- rsvp
  'rsvp.label': 'RSVP: {status}',
  'rsvp.clear': 'Clear RSVP',
  'rsvp.signIn': 'Sign in to RSVP',

  // ------------------------------------------------------------ calendar
  'calendar.addToYour': 'Add to your ',
  'calendar.addTheseToYour': 'Add these events to your ',
  'calendar.ical': 'iCal',
  'calendar.googleCalendar': 'Google Calendar',
  'calendar.rss': 'RSS',
  'calendar.rssReader': 'RSS reader',

  // ------------------------------------------------- location explainer
  'location.title': 'Find events near you',
  'location.body':
    'This works best if you share your location. Location data is not shared outside of your browser and is only used to search for events nearby. We don’t keep it on our servers, and only your browser has permission to access it.',
  'location.permissionNote': 'Your browser will ask for permission next.',
  'location.waiting': 'Waiting for your browser…',
  'location.share': 'Share my location',
  'publisher.listedBy': 'Event listed by',
  'publisher.via': 'via',

  // -------------------------------------------------------- when groups
  // The feed's section headings and the agenda's undated bucket (lib/display).
  'when.today': 'Today',
  'when.thisWeek': 'This week',
  'when.upcoming': 'Upcoming',
  'when.earlier': 'Earlier',
  'when.dateTbc': 'Date TBC',

  // ----------------------------------------------------------- time ago
  // The News rail's recency line. One count-varying entry per unit rather than
  // a shared "{count} {unit} ago": the unit noun inflects with the number in
  // Slovak, so a separately translated unit cannot be glued onto a number.
  'timeAgo.justNow': 'just now',
  'timeAgo.min': { one: '{count} min ago', other: '{count} mins ago' },
  'timeAgo.hour': { one: '{count} hour ago', other: '{count} hours ago' },
  'timeAgo.day': { one: '{count} day ago', other: '{count} days ago' },
  'timeAgo.week': { one: '{count} week ago', other: '{count} weeks ago' },
  'timeAgo.month': { one: '{count} month ago', other: '{count} months ago' },
  'timeAgo.year': { one: '{count} year ago', other: '{count} years ago' },

  // ------------------------------------------------------ activity lines
  // The card phrase of lib/activity/display.ts. The solo forms take a name,
  // the counted forms a number.
  'activityLine.someone': 'Someone',
  'activityLine.solo.going': '{who} is going…',
  'activityLine.solo.interested': '{who} is interested…',
  'activityLine.solo.posted': '{who} posted…',
  'activityLine.count.going': { one: '{count} going', other: '{count} going' },
  'activityLine.count.interested': {
    one: '{count} interested',
    other: '{count} interested',
  },
  'activityLine.count.posted': {
    one: '{count} posted',
    other: '{count} posted',
  },

  // ----------------------------------------------------- loading labels
  // The skeletons' accessible names, which say what is loading.
  'skeleton.signIn': 'sign in',
  'skeleton.loading': 'Loading {what}',
  'skeleton.events': 'events',
  'skeleton.savedEvents': 'your saved events',
  'skeleton.feed': 'your feed',
  'skeleton.activity': 'activity',
  'skeleton.followSuggestions': 'follow suggestions',
  'skeleton.topics': 'topics',
  'skeleton.map': 'map',
  'skeleton.event': 'event',
  'skeleton.venue': 'venue',
  'skeleton.page': 'page',
  'skeleton.onboarding': 'onboarding',
} as const
