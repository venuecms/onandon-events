import type { Translator } from '#/lib/i18n/translate'

// When the For You activity column is worth fetching for itself.
//
// Signed in it never is: fetchForYou answers the column and the personal feed
// in one round trip. Signed out the column is the only thing on the landing
// page wanting a payload, so the read lives here rather than on the SSR path
// — and the aside is `hidden lg:block`, which CSS hides below the breakpoint
// while React still mounts it. An unguarded fetch would pay the heaviest read
// in the app for a column a phone cannot show.
//
// The input is `boolean | null` because the viewport is not knowable during
// SSR, and "unknown" must read as "don't fetch yet" rather than as false.
//
// "Yet" is load-bearing: a genuinely unobservable viewport resolves to a real
// boolean through useMediaQuery's `whenUnobservable`, so it cannot stay null
// past its effect and a permanent "never fetch" is not reachable.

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
  t: Translator,
  pending: boolean,
  payload: { items: unknown[]; degraded: boolean } | undefined,
): string {
  if (pending) return t('activity.statusLoading')
  if (payload === undefined) return ''
  if (payload.degraded) return t('activity.statusFailed')
  const { length } = payload.items
  if (length === 0) return t('activity.empty')
  // Count-varying on the item count, which is the whole reason it is a
  // catalog entry rather than a template: `length === 1 ? 'item' : 'items'`
  // is the two-form assumption that is wrong in Slovak, where 2–4 takes a
  // third form again.
  return t('activity.statusLoaded', { count: length })
}
