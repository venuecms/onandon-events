import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Star, X } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { track } from '#/lib/analytics/client'
import { submitRsvp } from '#/lib/rsvp/functions'
import {
  patchViewerEventState,
  viewerEventStateQuery,
} from '#/lib/viewer/queries'
import { withRsvp } from '#/lib/viewer/state'
import type { RsvpStatus } from '#/lib/rsvp/types'

const OPTIONS: Array<{
  status: RsvpStatus
  label: string
  Icon: typeof Check
}> = [
  { status: 'going', label: 'Going', Icon: Check },
  { status: 'interested', label: 'Interested', Icon: Star },
  { status: 'notgoing', label: "Can't go", Icon: X },
]

export function RsvpButtons({
  did,
  rkey,
  viewerDid,
}: {
  did: string
  rkey: string
  viewerDid: string | null
}) {
  const queryClient = useQueryClient()
  // Fetched here rather than awaited by the route loader, so the page paints
  // without waiting on the viewer's own PDS (VEN-861). CurationButtons asks
  // for the same entry, so the two controls share one request.
  const options = viewerEventStateQuery(viewerDid, { did, rkey })
  const { data, isError, isFetching } = useQuery(options)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // The server's answer wins over the root loader's: getCurrentUser is the
  // cheap KV read that can outlive a dead OAuth grant, so a viewer whose
  // grant has died is signed-in to the header and signed-out to this read.
  // Offering them RSVP buttons would only produce a failed write.
  const signedIn = data?.signedIn ?? viewerDid !== null
  const rsvp = data?.rsvp
  const status = rsvp?.status ?? null

  async function select(next: RsvpStatus) {
    // Clicking the active status toggles the RSVP off.
    const target = status === next ? null : next
    setPending(true)
    setError(null)
    try {
      const result = await submitRsvp({
        data: {
          did,
          rkey,
          status: target,
          // A revisit paints the cached entry and reconverges behind it, so
          // while that read is in flight the key on screen may already be
          // wrong — the viewer could have RSVP'd in another client since.
          // Reported as unknown (undefined) rather than trusted, so the
          // server rescans instead of creating a second record (VEN-845).
          knownRkey: isFetching ? undefined : rsvp?.rkey,
        },
      })
      // Into the shared entry, not local state: CurationButtons reads the
      // same one, and the patch leaves its half of the state alone.
      patchViewerEventState(queryClient, options.queryKey, (prev) =>
        withRsvp(prev, result),
      )
      // `target`, not `next`: clicking the active status clears the RSVP,
      // and counting that as another "going" would make the status
      // breakdown a count of clicks rather than of RSVPs.
      track('rsvp submitted', { did, rkey, status: target ?? 'cleared' })
    } catch {
      setError('Could not save your RSVP. Try again.')
    } finally {
      setPending(false)
    }
  }

  // Inert while the status isn't an answer — the read hasn't landed, or it
  // landed degraded. `select` reads the current status to decide whether a
  // click sets or clears it, so acting on a `null` the scan never confirmed
  // would show the viewer's existing RSVP being replaced by a fresh one.
  // Signed out there is nothing to wait for.
  const unresolved = signedIn && (rsvp === undefined || rsvp.degraded)
  const disabled = !signedIn || unresolved || pending
  // Explained once it won't resolve on its own: either the server said the
  // scan failed, or the round trip itself didn't complete. A first read
  // still in flight is just briefly inert, and react-query keeps the last
  // value through a failed refetch — buttons driven by a usable value must
  // not carry an error line.
  const note =
    error ??
    (unresolved && (rsvp !== undefined || isError)
      ? 'Could not load your RSVP.'
      : null)

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        {OPTIONS.map(({ status: s, label, Icon }) => (
          <Button
            key={s}
            size="sm"
            variant={status === s ? 'default' : 'outline'}
            disabled={disabled}
            aria-pressed={status === s}
            onClick={() => select(s)}
          >
            <Icon className="size-4" aria-hidden />
            {label}
          </Button>
        ))}
        {!signedIn ? (
          <span className="text-sm text-muted-foreground">Sign in to RSVP</span>
        ) : null}
      </div>
      {note ? <span className="text-sm text-destructive">{note}</span> : null}
    </div>
  )
}
