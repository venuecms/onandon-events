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
// (lg and up) and the bottom tab bar (below lg). Both read this model.
//
// Paths stay a literal union so `to` keeps checking against the generated
// route tree instead of widening to string.
export type NavPath = '/' | '/events' | '/map' | '/activity' | '/saved'

/** Routes that read the shared event filter params. */
export const SEARCH_AWARE_PATHS = ['/events', '/map'] as const

export interface NavDestination {
  to: NavPath
  /**
   * The message key for this tab's label, not the label (VEN-1096). This model
   * is a module-level constant, evaluated once at import — long before any
   * viewer's locale is known — so it cannot hold translated copy. The two rows
   * that render it call `useTranslate` themselves, which also keeps the
   * "header and bottom bar cannot disagree" invariant intact: they still share
   * one list, and now one key per entry as well.
   *
   * `PlainMessageKey` rather than `MessageKey`: a tab label takes no params,
   * and saying so is what lets the rows call `t(item.labelKey)` at all — a key
   * typed as the whole catalog would demand every placeholder in it.
   */
  labelKey: PlainMessageKey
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

// What a tab carries across: the filters, for the two tabs that read them.
// Not the location — that is device state now (VEN-1085), so it stays put on
// the way to every tab without a param having to carry it.
//
// It took a `signedIn` for that reason until VEN-1085: For You carried the
// location params alone, and only for a signed-in viewer, because a filtered
// `/` sends a signed-out one to /events and would have left them no way to
// the landing page. With no location in the URL there is nothing for `/` to
// carry, so nothing here varies by viewer.
export function tabSearch(item: NavDestination) {
  return item.carriesSearch ? toUrlFilters : undefined
}

// Order is the claim this row makes about the app: the viewer's own pages
// first, then the way into everything else.
//
// The bottom bar has a tab this row doesn't (Activity, which lives in a column
// beside For You from lg up), so the two can never be the same list — but the
// destinations they share have to appear in the same order, or crossing the
// breakpoint silently swaps two tabs under the viewer's thumb. That is the
// invariant, and items.test.ts asserts it rather than leaving it to whoever
// edits one row next.
//
// "Search" rather than "All Events" (VEN-1000) — that page is a search box
// and its results, and the bottom bar has called it Search since VEN-990, so
// the header was the row disagreeing. More literally true since VEN-1081 took
// the facet pickers off that bar and left the box to do the searching. Being a
// search page is also why it goes last: it is where you go to look for
// something, not one of the places you keep.
//
// `exact` on it for the same reason the phone's copy has it: /events/$did/$rkey
// is nested under this path, and a tab reading "Search" lit while the viewer
// is reading one event is simply wrong about where they are.
export const HEADER_NAV = [
  // For You leads: it is the landing page, so the first tab is also where the
  // brand word goes (VEN-975).
  destination('/', 'nav.forYou', SparklesIcon),
  destination('/saved', 'nav.saved', BookmarkIcon),
  destination('/map', 'nav.map', MapIcon),
  destination('/events', 'nav.search', SearchIcon, { exact: true }),
] as const satisfies ReadonlyArray<NavDestination>

// Four real destinations, no placeholders: below lg this bar is the whole nav,
// where a dead tab costs more than it promises.
//
// Search points straight at /events rather than the /search alias, which
// redirects — pushing a history entry the redirect then replaces, so Back
// appears to do nothing, and leaving no tab lit where it lands. `exact` keeps
// it lit on the listing only, not on every event page nested under it.
//
// It carries the filters like every other filter-reading tab, so Map→listing
// stays a lateral switch rather than a reset; the listing's own Clear button
// is the one-tap way back to everything.
//
// Saved has to be here, since a tab existing only in the header would be
// unreachable on a phone. The order matches the header's, because this model
// exists so the two rows cannot disagree.
export const BOTTOM_NAV = [
  destination('/', 'nav.forYou', SparklesIcon),
  destination('/activity', 'nav.activity', BellIcon),
  destination('/saved', 'nav.saved', BookmarkIcon),
  destination('/map', 'nav.map', MapIcon),
  destination('/events', 'nav.search', SearchIcon, { exact: true }),
] as const satisfies ReadonlyArray<NavDestination>
