import { ActivityFeed } from '#/components/activity-feed'
import { ACTIVITY_COLUMN_ASIDE } from '#/lib/layout'
import type { ActivityPayload } from '#/lib/activity/types'

export function ActivityAside({
  payload,
  pending = false,
  status = '',
  timeZone,
}: {
  // Undefined while fetching, or when the column chose not to fetch.
  payload: ActivityPayload | undefined
  pending?: boolean
  // Empty for a column handed its payload.
  status?: string
  timeZone: string
}) {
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
  // Neither a payload nor a read: the column chose not to fetch, below the breakpoint where CSS hides it.
  return (
    <aside className={ACTIVITY_COLUMN_ASIDE}>
      {/* Outside everything that swaps: a region inserted with its own text announces nothing. Empty unless the
          caller passes a status, since announcing on every load is noise. */}
      <p role="status" aria-live="polite" className="sr-only">
        {status}
      </p>
      {content}
    </aside>
  )
}
