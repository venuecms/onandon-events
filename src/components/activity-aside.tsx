import { ActivityFeed } from '#/components/activity-feed'
import { Button } from '#/components/ui/button'
import type { ActivityPayload } from '#/lib/activity/types'

// The aside a self-fetching activity column renders into: the `hidden
// lg:block` shell, its always-mounted live region, and the collapsed/open/
// nothing-yet branching. Shared by the landing page's public column and the
// event page's account column (VEN-1037) for the same reason their read
// logic shares useActivityColumn: the rules in here — the region above
// everything that swaps, the pending gate — are comment-load-bearing, and a
// second executable copy is where a fix to one column silently misses the
// other.
export function ActivityAside({
  payload,
  pending = false,
  status = '',
  timeZone,
  closed = false,
  onClosedChange,
  emptyHint,
}: {
  // Undefined while the column is fetching its own payload, and for as long
  // as it has decided not to.
  payload: ActivityPayload | undefined
  pending?: boolean
  // What the live region should say. Empty for a column that was handed its
  // payload — see the region below.
  status?: string
  timeZone: string
  // Default false — pinned open — for a column with no collapse control,
  // like the placeholder aside that only holds its grid track.
  closed?: boolean | null
  // Absent on a column with no ✕; the collapsed branch below renders only
  // when this exists, so the pair cannot produce a button that does nothing.
  onClosedChange?: (next: boolean) => void
  // Scope-specific empty-state copy; the default is ActivityFeed's
  // viewer-scoped wording.
  emptyHint?: string
}) {
  // Assembled in statements rather than a nested ternary in the JSX: the
  // reason each empty case is empty needs a comment, and prettier rewrites
  // comments inside a conditional expression into nonsense.
  let content = null
  if (closed === true && onClosedChange) {
    // Collapsed by the viewer, with the way back.
    content = (
      <div className="flex justify-end">
        <Button
          variant="outline"
          size="sm"
          onClick={() => onClosedChange(false)}
        >
          Show activity
        </Button>
      </div>
    )
  } else if (closed === false && (payload !== undefined || pending)) {
    // Open, with a payload or a read on the way to one. The pending case is
    // where "Show activity" leads: before VEN-978 the payload was
    // loader-primed and reopening was instant, and now it is the heaviest
    // read in the app — so the button cannot vanish into a blank column with
    // no way back. ActivityFeed renders both, keeping its header and ✕ in
    // every state so the reveal doesn't reflow.
    content = (
      <ActivityFeed
        items={payload?.items ?? []}
        signedIn={payload?.signedIn ?? false}
        timeZone={timeZone}
        degraded={payload?.degraded ?? false}
        pending={payload === undefined}
        emptyHint={emptyHint}
        onClose={onClosedChange ? () => onClosedChange(true) : undefined}
      />
    )
  }
  // What is left paints nothing, and shouldn't: `closed === null` is the
  // preference not read yet, where painting the open column and then
  // collapsing it would shift the whole page; and an open column with neither
  // a payload nor a read in flight is one that decided not to fetch — below
  // the breakpoint, where CSS hides this aside anyway.
  return (
    <aside className="hidden lg:block">
      {/* The live region sits out here, above everything that swaps: a region
          inserted together with its own text announces nothing, and every
          element below this is mounted or unmounted by the states it would
          be reporting on. Screen-reader only — the visible "Loading
          activity…" is ActivityFeed's, under the header it will keep, and the
          visible degraded panel's wording is its own.

          Always mounted, and empty unless the caller gave it something to
          say. Only a column that was waited on does: the signed-in landing
          column arrives with its payload already awaited, so there is no wait
          to report and announcing the item count on every load would be the
          "narrating an idle page" noise activityColumnStatus exists to
          avoid. */}
      <p role="status" aria-live="polite" className="sr-only">
        {status}
      </p>
      {content}
    </aside>
  )
}
