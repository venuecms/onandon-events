// The English catalog, and the source of truth for the i18n layer: `MessageKey`
// is `keyof typeof en`, and every other catalog is typed as "exactly these
// keys, with a plural object wherever this one has one". Flat dotted keys
// rather than nested objects, so the placeholder types can read the message
// literal out of `(typeof en)[K]` and a key greps as one token. `as const`
// preserves the string literals the placeholder types derive from; `satisfies`
// alone would widen every value to `string`.
export const en = {
  // common Copy that appears on more than one surface. A string used once lives
  // with its surface instead, so reusing an entry stays a real decision.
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

  // root shell
  'error.title': 'Something went wrong',
  'error.body': 'This page could not be loaded. Please try again.',
  'footer.tagline':
    '{brand} pulls together culture events via the decentralized AT Protocol.',
  'footer.builtBy': 'Built, maintained, and supported by Venue',

  // nav The tab labels, shared by the header row and the bottom bar — the
  // invariant nav/items.ts exists to hold, so both read the same key.
  'nav.forYou': 'For You',
  'nav.saved': 'Saved',
  'nav.map': 'Map',
  'nav.search': 'Search',
  'nav.add': 'Add',
  'nav.activity': 'Activity',
  'nav.primary': 'Primary',
  'header.accountMenu': '{label}, account menu',

  // language
  'language.label': 'Language',

  // theme
  'theme.label': 'Theme',
  'theme.darkMode': 'Dark mode',
  'theme.foreground': 'Foreground',
  'theme.reset': 'Reset',
  'theme.lowContrast': 'Text is hard to read in this colour.',

  // images
  'images.label': 'Images',

  // smash
  'smash.mode': 'Smash mode',
  'smash.stop': 'Stop smashing',

  // home (For You feed)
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

  // events listing
  'events.feedError': 'The feed couldn’t be loaded right now.',

  // event page
  'event.breadcrumb': 'Events',
  'event.lineup': 'Lineup',
  'event.moreFromAccount': 'No other upcoming events from this account.',
  'event.loadError': 'Events couldn’t be loaded right now.',
  'event.thisAccount': 'this account',
  'event.loadMoreError': 'Couldn’t load more events.',

  // saved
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

  // activity
  'activity.title': 'Activity',
  'activity.loadError': 'Activity couldn’t be loaded right now.',
  'activity.empty': 'No activity yet.',
  'activity.feedLabel': 'Activity feed',
  'activity.columnTitle': 'Activity Feed',

  // map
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

  // login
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

  // welcome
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

  // venue page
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

  // news
  'news.title': 'News',
  'news.loadError': 'News couldn’t be loaded right now.',
  'news.loading': 'Loading news…',
  'news.empty': 'No posts yet.',
  'news.viewOnBluesky': '— view post on Bluesky',

  // filters
  'filters.searchPlaceholder': 'Search events, artists, places…',
  'filters.clearSearch': 'Clear search',
  'filters.removeFilter': 'Remove {kind} filter {value}',
  'filters.showingWithin': 'Showing events within {radius} km of {place}.',
  'filters.yourLocation': 'your location',
  'filters.radiusLabel': 'Search radius: {radius} km',
  'filters.locationLabel': 'Location: {label}',
  'filters.citiesPlaceholder': 'Search cities…',
  'filters.citiesError': 'Couldn’t search cities — try again.',
  // The filter kinds named by filters.removeFilter, so the accessible name of a
  // chip is translated rather than carrying the raw param name.
  'filters.kind.tag': 'tag',
  'filters.kind.artist': 'artist',
  'filters.kind.location': 'location',
  'filters.kind.mode': 'mode',

  // discovery
  'discovery.followSuggestions': 'Follow Suggestions',
  'discovery.followSuggestionsLabel': 'Follow suggestions',
  'discovery.seeAllSuggestions': 'see all suggestions',
  'discovery.topics': 'Genres, Artforms & Topics',
  'discovery.topicsLabel': 'Genres, artforms and topics',
  'discovery.signInToCurate': 'Sign in to curate your feed',
  'discovery.savedLoadError': 'Could not load your saved events.',

  // onboarding
  'onboarding.newHere': 'New here?',
  'onboarding.nudge':
    'Pick your city and a starter pack of organizers to follow.',
  'onboarding.dismiss': 'Dismiss welcome',
  'onboarding.yourInterests': 'Your interests:',
  // FollowNothingNote, split at the <Link> in the sentence's middle. The
  // sentence-final period stays in the JSX — the same mark in all five
  // languages.
  'onboarding.followNothingBefore':
    'You’re not following any organizations yet — find some on the',
  'onboarding.followNothingLink': 'search page',
  'onboarding.followNothingAfter': 'and their events show up here',
  // Starter packs reach the client through a Redis-cached server fn, so they
  // must not be translated there: one locale's render would be served to every
  // other. The pack's stable `slug` is the key and the card translates it.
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

  // rsvp
  'rsvp.label': 'RSVP: {status}',
  'rsvp.clear': 'Clear RSVP',
  'rsvp.signIn': 'Sign in to RSVP',

  // calendar
  'calendar.addToYour': 'Add to your ',
  'calendar.addTheseToYour': 'Add these events to your ',
  'calendar.ical': 'iCal',
  'calendar.googleCalendar': 'Google Calendar',
  'calendar.rss': 'RSS',
  'calendar.rssReader': 'RSS reader',

  // location explainer
  'location.title': 'Find events near you',
  'location.body':
    'This works best if you share your location. Location data is not shared outside of your browser and is only used to search for events nearby. We don’t keep it on our servers, and only your browser has permission to access it.',
  'location.permissionNote': 'Your browser will ask for permission next.',
  'location.waiting': 'Waiting for your browser…',
  'location.share': 'Share my location',
  // compose The Add-an-event modal (VEN-1143) and the plus that opens it.
  'compose.add': 'Add an event',
  'compose.body':
    'Published to your own account, and listed on {brand} right away.',
  'compose.name': 'Title',
  'compose.namePlaceholder': 'What is happening?',
  'compose.description': 'Description',
  'compose.descriptionPlaceholder':
    'Who is playing, what to expect, how to get in.',
  'compose.location': 'Location',
  'compose.locationPlaceholder': 'Venue, city',
  'compose.findPlace': 'Find',
  'compose.placeOptions': 'Pick the right address',
  'compose.placePinned': 'Pinned to {address} ({lat}, {lng})',
  'compose.placeNotFound':
    'No address found. Try adding the city or the country.',
  'compose.placeFailed':
    'The address lookup is unavailable right now. The event can still be published without it.',
  'compose.startsAt': 'Starts',
  'compose.endsAt': 'Ends',
  'compose.endWithoutStart': 'Add a start time before the end time.',
  'compose.endBeforeStart': 'The end time has to be after the start time.',
  'compose.tags': 'Tags',
  'compose.tagsPlaceholder': 'Add a tag and press Enter',
  'compose.removeTag': 'Remove {tag}',
  'compose.cover': 'Image',
  'compose.imageUnreadable': 'That file could not be read as an image.',
  'compose.imageTooLarge': 'That image is too large. Try a smaller one.',
  'compose.tooOld': 'That start date is too far in the past to list here.',
  'compose.failed':
    'The event could not be published. Try again, or sign in again if it keeps failing.',
  'compose.publish': 'Publish',
  'compose.publishing': 'Publishing…',

  // event menu The card's own menu, on a card the viewer published (VEN-1145).
  'eventMenu.label': 'Options for {name}',
  'eventMenu.delete': 'Delete event',
  'eventMenu.confirmTitle': 'Delete this event?',
  'eventMenu.confirmBody':
    'This removes {name} from your account and from every listing of it. It cannot be undone.',
  'eventMenu.confirm': 'Delete for good',
  'eventMenu.deleting': 'Deleting…',
  'eventMenu.deleted': 'Event deleted',
  'eventMenu.deleteFailed':
    'The event could not be deleted. Try again, or sign in again if it keeps failing.',

  'publisher.listedBy': 'Event listed by',
  'publisher.via': 'via',

  // when groups The feed's section headings and the agenda's undated bucket
  // (lib/display).
  'when.today': 'Today',
  'when.thisWeek': 'This week',
  'when.upcoming': 'Upcoming',
  'when.earlier': 'Earlier',
  'when.dateTbc': 'Date TBC',

  // time ago The News rail's recency line, one entry per unit — see
  // lib/display.ts.
  'timeAgo.justNow': 'just now',
  'timeAgo.min': { one: '{count} min ago', other: '{count} mins ago' },
  'timeAgo.hour': { one: '{count} hour ago', other: '{count} hours ago' },
  'timeAgo.day': { one: '{count} day ago', other: '{count} days ago' },
  'timeAgo.week': { one: '{count} week ago', other: '{count} weeks ago' },
  'timeAgo.month': { one: '{count} month ago', other: '{count} months ago' },
  'timeAgo.year': { one: '{count} year ago', other: '{count} years ago' },

  // activity lines The card phrase of lib/activity/display.ts. The solo forms
  // take a name, the counted forms a number.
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

  // loading labels The skeletons' accessible names, which say what is loading.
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

  // curation
  'curation.save': 'Save',
  'curation.saved': 'Saved',

  // map (pin and scope)
  'map.eventsAtLocation': 'Events at this location',
  'map.thisLocationTitle': 'This location',
  // Lowercase: interpolated mid-sentence into map.pinAtLocation, where the
  // other is a heading. Several languages also need a different case form
  // there, which is the other reason these are two keys. is a heading. Several
  // languages also need a different case form there.
  'map.thisLocation': 'this location',
  'map.pinAtLocation': {
    one: '{count} event at {where}',
    other: '{count} events at {where}',
  },
  'map.scope.followed': 'Events from venues you follow.',
  'common.aggregated': {
    one: '{count} event aggregated from the open social web.',
    other: '{count} events aggregated from the open social web.',
  },
  'common.matchesFilters': {
    one: '{label} matches these filters.',
    other: '{label} match these filters.',
  },
  // The eight coverage sentences, one key per case rather than assembled from a
  // noun and a count — see lib/map/coverage.ts.
  'map.coverage.noneMatch': 'No events match these filters.',
  'common.indexEmpty': 'No events in the index yet — check back soon.',
  'map.coverage.noCoordsFiltered': {
    one: 'The one matching event publishes no map coordinates.',
    other: 'None of the {count} matching events publish map coordinates.',
  },
  'map.coverage.noCoords': {
    one: 'The one event publishes no map coordinates.',
    other: 'None of the {count} events publish map coordinates.',
  },
  'map.coverage.allFiltered': {
    one: 'The one matching event is on the map.',
    other: 'All {count} matching events are on the map.',
  },
  'map.coverage.all': {
    one: 'The one event is on the map.',
    other: 'All {count} events are on the map.',
  },
  // `count` is the *plotted* number, not the matched total, because the verb
  // agrees with it: "1 of 5 matching events has", "9 of 40 … have". agrees with
  // it: "1 of 5 matching events has", "9 of 40 … have".
  'map.coverage.someFiltered': {
    one: '{count} of {total} matching events has map coordinates.',
    other: '{count} of {total} matching events have map coordinates.',
  },
  'map.coverage.some': {
    one: '{count} of {total} events has map coordinates.',
    other: '{count} of {total} events have map coordinates.',
  },

  // activity (counts)
  'activity.emptySignedIn':
    'When people you follow — or anyone at your followed venues’ events — are going or interested, it shows up here.',
  'activity.emptySignedOut':
    'When people are going to or interested in events, it shows up here.',
  'activity.statusLoading': 'Loading activity…',
  'activity.statusFailed': 'Activity couldn’t be loaded.',
  'activity.statusLoaded': {
    one: 'Activity loaded, {count} item.',
    other: 'Activity loaded, {count} items.',
  },

  // filters (radius, cities)
  'filters.radiusOption': 'Within {radius} km',
  'filters.citiesSearching': 'Searching…',
  'filters.citiesNoMatches': 'No matches.',

  // page bodies
  'calendar.or': 'or',
  'login.continue': 'Continue',

  'event.moreEventsFrom': 'More events from {name}',
  'event.allEventsFrom': 'All events from {name}',

  'events.lookingForMore': 'Looking for more events…',
  'events.noFilterMatches': 'No events match these filters yet.',

  'home.noUpcoming': 'No upcoming events yet.',
  'home.searchingFeed': 'Searching your feed…',
  'home.filtering': 'Filtering your feed.',
  'home.friendsDegraded':
    'Some of what your friends are up to couldn’t be loaded right now.',
  'home.friendsHint':
    ' — events your Bluesky friends are going to, or putting on, show up here too',
  // One sentence split at a link in its middle: a placeholder can only carry a
  // string, and that middle is a React <Link>. The sentence-final period stays
  // in the JSX — the same mark in all five languages.
  'home.trySearchBefore': 'Try the same search across',
  'home.buildFeedBefore': 'Save an event or follow a venue from any',
  'home.buildFeedAfter': 'to build your feed',

  'map.needsLocation':
    'Share your location or pick a city to see what’s nearby.',
  'map.orPickCity': 'Or pick a city in the filters above.',
  'map.findingYou': 'Finding you…',
  'map.useMyLocation': 'Use my location',

  'news.viewPost': 'view post',
  'news.emptyWhy': 'When {name} posts on Bluesky, it shows up here.',

  'saved.scopeComplete': 'Every event you’ve saved, soonest first.',
  'saved.scopePrefix': 'Your most recently saved events, soonest first.',
  'saved.emptyWhy':
    'Events drop out once they are long past, and {brand} only indexes repos it has discovered.',
  'saved.emptyHowBefore': 'Open any',
  'saved.emptyHowLink': 'event',
  'saved.emptyHowAfter': 'and tap Save to keep it here.',

  // The sign-up hosts' one-line descriptions, keyed off the provider's slug.
  // see SignupProvider.blurbKey.
  'signup.blacksky': 'Community-run hosting by the Blacksky collective.',
  'signup.eurosky': 'Accounts hosted in Europe by Eurosky.',
  'signup.bluesky': 'The Bluesky app’s own account host.',

  // Kept apart from home.scopeFollowing and welcome.following even though
  // English spells all three "Following": this pair is a control, whose states
  // a language may inflect differently from a badge reporting the same fact.
  'venue.follow': 'Follow',
  'venue.following': 'Following',
  'venue.followThisVenue': 'Follow this venue',
  'venue.followingThisVenue': 'Following this venue',
  'venue.signInToFollow': 'Sign in to follow this venue',
  'venue.yoursManage': 'This is your venue — you manage this page.',
  'venue.yoursClaim':
    'This is your account. Claim this page to introduce your venue.',
  'venue.editPage': 'Edit venue page',
  'venue.claimThis': 'Claim this venue',
  'venue.claimVenue': 'Claim venue',
  'venue.linkMustBeHttp': 'The link must be an http(s) URL.',
  'venue.saveError': 'Could not save your venue page. Try again.',
  'event.startTime': 'start time:',
  'event.endTime': 'end time:',
  'rsvp.saveError': 'Could not save your RSVP. Try again.',
  'rsvp.loadError': 'Could not load your RSVP.',
  // controls, failures and document head
  'filters.nearMe': 'Near Me',
  'filters.anywhere': 'Anywhere',
  'rsvp.rsvp': 'RSVP',
  'rsvp.going': 'Going',
  'rsvp.interested': 'Interested',
  'rsvp.notGoing': 'Can’t go',
  'curation.saveError': 'Could not update your saved events. Try again.',
  'location.unavailable': 'Location is not available in this browser.',
  'location.denied': 'Could not get your location — check browser permissions.',
  'meta.tagline': 'events across the open social web',
  'meta.description':
    'Discover, search, and follow events published on the AT Protocol.',
  // The lexicon's event statuses, said rather than printed as the raw token.
  'eventStatus.cancelled': 'cancelled',
  'eventStatus.postponed': 'postponed',
  'eventStatus.planned': 'planned',
  'eventStatus.rescheduled': 'rescheduled',
} as const
