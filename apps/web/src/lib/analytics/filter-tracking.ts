import { hasActiveFilters, toEventFilters } from '#/lib/events/filter'
import type { EventFilters } from '#/lib/events/types'

// When to report an `events filtered` event, as a pure state machine.
//
// It lives apart from the hook that drives it because the suite has no DOM
// environment, so a hook cannot be rendered — and this is the part worth
// testing: every mistake here is silent, producing events nobody applied or
// swallowing ones they did.

// What the route last asked the URL for: a patch from one of the filter
// controls, or the Clear button.
export type FilterIntent =
  { kind: 'patch'; patch: Partial<EventFilters> } | { kind: 'clear' }

export type FilterTracking = {
  // The requested filter change, until a resolve settles it.
  intent: FilterIntent | null
}

export const INITIAL_FILTER_TRACKING: FilterTracking = { intent: null }

// Identity of a filter state, for recognising a change.
//
// Over the *raw* filters, deliberately — not over the reported payload. The
// payload coarsens the query to a length bucket so typed text never leaves
// the browser, and comparing those instead meant two different searches of
// similar length looked identical: searching "jazz" and then "funk" reported
// one event, not two. This string never leaves the browser.
//
// Derived from the object rather than a hand-kept key list, so a filter
// added to EventFilters later cannot be invisible here (which would make
// changing it report nothing). Absent and undefined are the same state.
//
// The cast is the honest type, and the same one filterParamEntries needs in
// event-filters.tsx: Object.entries drops `undefined` from the value type of
// optional properties, but toEventFilters writes every key explicitly, so an
// unset filter really does arrive as undefined at runtime.
export function searchSignature(search: EventFilters): string {
  const entries = Object.entries(search) as Array<
    [string, string | number | string[] | undefined]
  >
  return entries
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, value]) => `${name}=${String(value)}`)
    .join('&')
}

// Whether the filters now in the URL are the ones `intent` asked for.
//
// This is what distinguishes "the viewer changed a filter" from "the URL
// moved on its own" — back/forward changes the filters without remounting
// anything, and an `events filtered` event there would invent a filter
// nobody applied.
//
// A plain "did I just apply something" flag cannot do this job: an apply
// that resolves to the filters already in the URL never produces a change
// for the flag to be consumed by, so it stays set and the *next* back
// navigation inherits it. Matching the intent against the URL has no such
// latch — a superseded intent simply stops matching.
//
// "The filters" are not only the URL's: the location lives in a store since
// VEN-1085, and the routes hand this the merged set (see useLocatedFilters),
// so a location pick resolves when the store says it landed.
//
// The patch is normalized first, because a control passes raw values
// (`{ q: 'jaz ' }`, `{ mode: 'all' }`) while `search` has already been
// through a normalizer. Only the keys the patch set are compared; the rest
// of the filters are free to differ.
export function intentLanded(
  intent: FilterIntent,
  search: EventFilters,
): boolean {
  if (intent.kind === 'clear') return !hasActiveFilters(search)
  const normalized = toEventFilters(intent.patch)
  const keys = Object.keys(intent.patch) as Array<keyof EventFilters>
  // By value: a list of tags is a fresh array on each side.
  return keys.every(
    (key) => JSON.stringify(normalized[key]) === JSON.stringify(search[key]),
  )
}

// A filter control was used. Returns the state to hold until a resolve
// settles it.
export function requestFilters(
  state: FilterTracking,
  intent: FilterIntent,
  search: EventFilters,
): FilterTracking {
  // An intent the URL already satisfies is a no-op — pressing Search with
  // the query already applied, re-picking the value already set. Recording
  // it would be the latch described above, and the caller resolves only on a
  // change, so nothing would come along to settle it. It would sit
  // outstanding until some later filter change satisfied it and reported a
  // filter nobody applied. `{ q: '' }` is the sharp case: it normalizes to
  // `q: undefined`, which matches any later search without a query at all.
  //
  // A no-op leaves whatever was already outstanding alone rather than
  // clearing it: `search` here is the URL as it stands, so during the window
  // between a real apply and the router committing it, a second no-op apply
  // is judged against the *old* filters — and dropping the in-flight intent
  // there would lose a change the viewer really did make.
  if (intentLanded(intent, search)) return state
  return { ...state, intent }
}

// The filters changed. Returns the next state, and whether this change is one
// the viewer made.
//
// The caller must only call this when the filters actually changed —
// `searchSignature` is how it knows. That is what makes an outstanding intent
// unambiguous here: a change that is not this intent landing is a change that
// superseded it, never one still in flight. So the intent is spent either
// way, and nothing can latch.
export function resolveFilters(
  state: FilterTracking,
  search: EventFilters,
): { state: FilterTracking; report: boolean } {
  const intent = state.intent
  // Nothing was requested, so whatever moved the filters, the viewer did not
  // do it with a control here: mount, a shared link, back/forward. The
  // pageview already records the URL they arrived on.
  if (intent === null) return { state: { intent: null }, report: false }
  return { state: { intent: null }, report: intentLanded(intent, search) }
}
