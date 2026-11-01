import {
  BellIcon,
  CalendarDaysIcon,
  MapIcon,
  SearchIcon,
  SparklesIcon,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

// The primary nav lives in two places that must not drift: the header tab row
// (lg and up) and the bottom tab bar (below lg). Both read this model.
//
// Paths stay a literal union so `to` keeps checking against the generated
// route tree instead of widening to string.
export type NavPath = '/' | '/events' | '/map' | '/activity'

/** Routes that read the shared event filter params. */
export const SEARCH_AWARE_PATHS = ['/events', '/map'] as const

export interface NavDestination {
  to: NavPath
  label: string
  /** Rendered by the bottom tab bar; the header row is labels only. */
  icon: LucideIcon
  /**
   * Carry the viewer's current filters across — the filters themselves, read
   * back through the same validator the two routes use, not the raw query
   * string: an `error` or `returnTo` picked up on the way through /login
   * would otherwise ride along through every later tab switch. Derived, not
   * declared: a hand-written flag that disagreed with the route would drop
   * the filters silently, and nothing outside the viewer's screen would say
   * so.
   */
  carriesSearch: boolean
  /** Light up on this path alone, not on the routes nested under it. */
  exact?: boolean
  /**
   * What the router compares to decide whether this tab is lit. Matching on
   * the path alone is the whole point: the location holds the raw parsed
   * params and the link holds the validated ones, so `/events?q=2026` (the
   * number 2026 in one, the string '2026' in the other) would leave the tab
   * dark on the very page it points at. No two destinations here differ only
   * by their params, so there is nothing for a search comparison to tell
   * apart. Built once per destination so the object identity is stable
   * across renders.
   */
  activeOptions: { exact: boolean; includeSearch: boolean }
}

function destination<T extends NavPath>(
  to: T,
  label: string,
  icon: LucideIcon,
  options: { exact?: boolean } = {},
): NavDestination & { to: T } {
  return {
    to,
    label,
    icon,
    carriesSearch: (SEARCH_AWARE_PATHS as ReadonlyArray<string>).includes(to),
    ...options,
    activeOptions: { exact: options.exact ?? false, includeSearch: false },
  }
}

export const HEADER_NAV = [
  // For You leads: it is the landing page, so the first tab is also where the
  // brand word goes (VEN-975).
  destination('/', 'For You', SparklesIcon),
  destination('/events', 'All Events', CalendarDaysIcon),
  destination('/map', 'Map', MapIcon),
] as const satisfies ReadonlyArray<NavDestination>

// VEN-990: four real destinations, no placeholders. Connections and Add Event
// were never wired up, and below lg this bar is the whole nav — a dead tab
// there costs more than it promises.
//
// Search is the phone's way to the listing and points straight at /events
// rather than the /search alias: the alias redirects, which would push a
// history entry the redirect then replaces (Back appears to do nothing) and
// leave no tab lit on the page it lands on. `exact` keeps it lit on the
// listing only, not on every event page nested under it.
//
// It carries the filters like every other filter-reading tab, where the
// Events tab it replaced cleared them. Below lg this bar is the whole nav,
// so Map→listing has to stay a lateral switch rather than a reset — and the
// listing renders its own Clear button whenever params are set, at every
// width, which is the one-tap way back to everything.
export const BOTTOM_NAV = [
  destination('/', 'For You', SparklesIcon),
  destination('/activity', 'Activity', BellIcon),
  destination('/events', 'Search', SearchIcon, { exact: true }),
  destination('/map', 'Map', MapIcon),
] as const satisfies ReadonlyArray<NavDestination>
