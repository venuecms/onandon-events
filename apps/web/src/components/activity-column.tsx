import { ActivityFeed } from '#/components/activity-feed'
import { ACTIVITY_COLUMN_ASIDE } from '#/lib/layout'
import type { ActivityPayload } from '#/lib/activity/types'

// The activity column's aside, shared by the landing page and the event
// page (VEN-1037) so the pending/degraded states and the live region around
// them cannot drift between the two.
export function ActivityAside({
  payload,
  pending = false,
  status = '',
  timeZone,
}: {
  // Undefined while the column is fetching its own payload, and for as long
  // as it has decided not to.
  payload: ActivityPayload | undefined
  pending?: boolean
  // What the live region should say. Empty for a column that was handed its
  // payload — see the region below.
  status?: string
  timeZone: string
}) {
  // Assembled in a statement rather than a ternary in the JSX: the reason the
  // empty case is empty needs a comment, and prettier rewrites comments
  // inside a conditional expression into nonsense.
  //
  // A payload, or a read on the way to one. The pending case is the whole of
  // the first paint since VEN-978 took the payload off the SSR path, and it
  // is the heaviest read in the app — so the column cannot sit blank while it
  // runs. ActivityFeed renders both, keeping its header in every state so the
  // reveal doesn't reflow.
  //
  // The column is never dismissible (VEN-1062): a ✕ here wrote a collapsed
  // state to the device, and the only way back out of it was a button that
  // existed on the two pages that draw the column.
  let content = null
  if (payload !== undefined || pending) {
    content = (
      <ActivityFeed
        items={payload?.items ?? []}
        signedIn={payload?.signedIn ?? false}
        timeZone={timeZone}
        degraded={payload?.degraded ?? false}
        pending={payload === undefined}
      />
    )
  }
  // What is left paints nothing, and shouldn't: a column with neither a
  // payload nor a read in flight is one that decided not to fetch — below the
  // breakpoint, where CSS hides this aside anyway.
  return (
    <aside className={ACTIVITY_COLUMN_ASIDE}>
      {/* The live region sits out here, above everything that swaps: a region
          inserted together with its own text announces nothing, and every
          element below this is mounted or unmounted by the states it would
          be reporting on. Screen-reader only — the visible wait is
          ActivityFeed's skeleton, under the header it will keep, and the
          visible degraded panel's wording is its own.

          Always mounted, and empty unless the caller gave it something to
          say. Only the self-fetching columns do: a column that arrives with
          its payload already awaited has no wait to report, and announcing
          the item count on every page load would be the "narrating an idle
          page" noise activityColumnStatus exists to avoid. */}
      <p role="status" aria-live="polite" className="sr-only">
        {status}
      </p>
      {content}
    </aside>
  )
}
