// When the For You activity column is worth fetching for itself.
//
// Signed in it never is: fetchForYou answers the column and the personal feed
// in one round trip, and the feed half is on the SSR path anyway. Signed out
// the column is the *only* thing on the landing page that wants a payload —
// the hero beside it needs none — so the read moved off the SSR path and into
// the column (VEN-978). Which means something now has to decide whether to
// pay for it at all, because one of the page's own facts says not to: the
// aside is `hidden lg:block`. CSS hides it below the breakpoint but React
// still mounts it, so on a phone an unguarded fetch would pay the heaviest
// read in the app for a column that cannot be seen — which is the SSR waste
// this change exists to remove, moved to the client rather than removed.
//
// (It used to be closable too, and a viewer who had closed it paid for no
// read at all. VEN-1062 took the ✕ away — a dismissal written to the device
// was a one-way door — so the viewport is the whole of the gate now.)
//
// The input is `boolean | null` because it is not knowable during SSR or on
// the first client render, and "unknown" must read as "don't fetch yet"
// rather than collapsing into false.
//
// "Yet" is load-bearing, and it is the caller's job to keep it true. Null
// here means the client hasn't answered, not that it can't: a viewport that
// is genuinely unobservable resolves to a real boolean through
// useMediaQuery's `whenUnobservable` (true for this column, so a viewer CSS
// is painting it for never sits beside an empty one). It cannot stay null
// past its effect, so a permanent null — which would read as "never fetch" —
// is not reachable from here.

// The viewport half of `hidden lg:block`, as a media query. 64rem is
// Tailwind's own `lg`; activity/column.test.ts holds the two together, since
// a class edit that moves the column to another breakpoint would otherwise
// leave this gate quietly disagreeing with what is on screen.
export const ACTIVITY_COLUMN_MEDIA = '(min-width: 64rem)'

export function shouldFetchActivityColumn(onScreen: boolean | null): boolean {
  return onScreen === true
}

// What the column's live region should be saying, given the same facts the
// visible column renders from.
//
// Every outcome gets words, not just the wait: clearing a polite live region
// announces nothing, so a reader told "Loading activity…" and then handed an
// empty string never learns how it went — including when it failed, where the
// visible degraded panel swaps in silently. Each branch below is a different
// string for that reason, and the loaded case counts because a plain "loaded"
// would not change between two reads and so would not be announced the second
// time.
//
// Empty while there is nothing to report: the column wasn't fetched at all,
// or this is the first render. A live region that opens by announcing an idle
// page is noise.
export function activityColumnStatus(
  pending: boolean,
  payload: { items: unknown[]; degraded: boolean } | undefined,
): string {
  if (pending) return 'Loading activity…'
  if (payload === undefined) return ''
  if (payload.degraded) return 'Activity couldn’t be loaded.'
  const { length } = payload.items
  if (length === 0) return 'No activity yet.'
  return `Activity loaded, ${length} ${length === 1 ? 'item' : 'items'}.`
}
