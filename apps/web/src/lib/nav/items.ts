import {
  BellIcon,
  BookmarkIcon,
  MapIcon,
  SearchIcon,
  SparklesIcon,
} from 'lucide-react'
import { toUrlFilters } from '#/lib/events/filter'
import { toMapSearch } from '#/lib/map/scope'
import type { LucideIcon } from 'lucide-react'
import type { PlainMessageKey } from '#/lib/i18n/messages'

// Shared by the header tab row and the bottom bar. Paths stay a literal union so
// `to` keeps checking against the route tree.
export type NavPath = '/' | '/events' | '/map' | '/activity' | '/saved'

export const SEARCH_AWARE_PATHS = ['/events', '/map'] as const

export interface NavDestination {
  to: NavPath
  /** A key, not the label: this model is evaluated at import, before the locale is known. */
  labelKey: PlainMessageKey
  icon: LucideIcon
  /** Read back through the routes' validator, so an `error` or `returnTo` can't ride along. */
  carriesSearch: boolean
  exact?: boolean
  /** Path only: the location holds parsed params and the link validated ones, so they never match. */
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

// Each tab's own validator: /map's keeps its scope flag, so tapping Map while
// already there doesn't silently put a viewer back on the followed map.
export function tabSearch(item: NavDestination) {
  if (!item.carriesSearch) return undefined
  return item.to === '/map' ? toMapSearch : toUrlFilters
}

// Shared destinations must keep the bottom bar's order (items.test.ts asserts it).
export const HEADER_NAV = [
  destination('/', 'nav.forYou', SparklesIcon),
  destination('/saved', 'nav.saved', BookmarkIcon),
  destination('/map', 'nav.map', MapIcon),
  destination('/events', 'nav.search', SearchIcon, { exact: true }),
] as const satisfies ReadonlyArray<NavDestination>

// /events, not the /search alias: its redirect makes Back appear to do nothing.
export const BOTTOM_NAV = [
  destination('/', 'nav.forYou', SparklesIcon),
  destination('/activity', 'nav.activity', BellIcon),
  destination('/saved', 'nav.saved', BookmarkIcon),
  destination('/map', 'nav.map', MapIcon),
  destination('/events', 'nav.search', SearchIcon, { exact: true }),
] as const satisfies ReadonlyArray<NavDestination>
