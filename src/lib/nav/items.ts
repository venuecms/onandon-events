import {
  BellIcon,
  BookmarkIcon,
  MapIcon,
  SearchIcon,
  SparklesIcon,
} from 'lucide-react'
import { toUrlFilters } from '#/lib/events/filter'
import type { LucideIcon } from 'lucide-react'
import type { PlainMessageKey } from '#/lib/i18n/messages'

// The primary nav lives in two places that must not drift: the header tab row
// and the bottom tab bar. Both read this model.
// Paths stay a literal union so `to` keeps checking against the generated route
// tree instead of widening to string.
export type NavPath = '/' | '/events' | '/map' | '/activity' | '/saved'

/** Routes that read the shared event filter params. */
export const SEARCH_AWARE_PATHS = ['/events', '/map'] as const

export interface NavDestination {
  to: NavPath
  /**
   * The message key for this tab's label, not the label: this model is evaluated at
   * import, long before any viewer's locale is known. `PlainMessageKey` because a
   * tab label takes no params, which is what lets the rows call `t(item.labelKey)`.
   */
  labelKey: PlainMessageKey
  /** Rendered by the bottom tab bar; the header row is labels only. */
  icon: LucideIcon
  /**
   * Carry the viewer's current filters across — read back through the same
   * validator the two routes use, not the raw query string, or an `error` or
   * `returnTo` picked up through /login would ride along. Derived, not
   * declared: a hand-written flag that disagreed with the route would drop the
   * filters silently.
   */
  carriesSearch: boolean
  /** Light up on this path alone, not on the routes nested under it. */
  exact?: boolean
  /**
   * What the router compares to decide whether this tab is lit. Matching on the
   * path alone is the point: the location holds the raw parsed params and the link
   * the validated ones, so `/events?q=2026` would leave the tab dark on the very
   * page it points at. Built once per destination, so the identity is stable.
   */
  activeOptions: { exact: boolean; includeSearch: boolean }
}

function destination<T extends NavPath>(
  to: T,
  labelKey: PlainMessageKey,
  icon: LucideIcon,
  options: { exact?: boolean } = {},
): NavDestination & { to: T } {
  return {
    to,
    labelKey,
    icon,
    carriesSearch: (SEARCH_AWARE_PATHS as ReadonlyArray<string>).includes(to),
    ...options,
    activeOptions: { exact: options.exact ?? false, includeSearch: false },
  }
}

// What a tab carries across: the filters, for the two tabs that read them. Not
// the location — that is device state now, so it stays put on the way to every
// tab without a param having to carry it.
// It took a `signedIn` for that reason until VEN-1085: For You carried the
// location params alone, and only signed in, because a filtered `/` sends a
// signed-out viewer to /events. With no location in the URL, nothing varies.
export function tabSearch(item: NavDestination) {
  return item.carriesSearch ? toUrlFilters : undefined
}

// Order is the claim this row makes about the app: the viewer's own pages first,
// then the way into everything else.
// The bottom bar has a tab this row doesn't, so the two can never be the same
// list — but the destinations they share have to appear in the same order, or
// crossing the breakpoint swaps two tabs under the viewer's thumb.
// items.test.ts asserts it.
// "Search" rather than "All Events": that page is a search box and its results,
// and the bottom bar has called it Search since VEN-990. Being a search page is
// also why it goes last — it is where you go to look for something.
// `exact` on it because /events/$did/$rkey is nested under this path, and a tab
// reading "Search" lit while the viewer is reading one event is wrong.
export const HEADER_NAV = [
  // For You leads: it is the landing page, so the first tab is also where the brand
  // word goes.
  destination('/', 'nav.forYou', SparklesIcon),
  destination('/saved', 'nav.saved', BookmarkIcon),
  destination('/map', 'nav.map', MapIcon),
  destination('/events', 'nav.search', SearchIcon, { exact: true }),
] as const satisfies ReadonlyArray<NavDestination>

// Four real destinations, no placeholders: below lg this bar is the whole nav,
// where a dead tab costs more than it promises.
// Search points straight at /events rather than the /search alias, which
// redirects — pushing a history entry the redirect then replaces, so Back appears
// to do nothing. `exact` keeps it lit on the listing only.
// It carries the filters like every other filter-reading tab, so Map→listing
// stays a lateral switch rather than a reset.
// Saved has to be here, since a tab existing only in the header would be
// unreachable on a phone. The order matches the header's.
export const BOTTOM_NAV = [
  destination('/', 'nav.forYou', SparklesIcon),
  destination('/activity', 'nav.activity', BellIcon),
  destination('/saved', 'nav.saved', BookmarkIcon),
  destination('/map', 'nav.map', MapIcon),
  destination('/events', 'nav.search', SearchIcon, { exact: true }),
] as const satisfies ReadonlyArray<NavDestination>
