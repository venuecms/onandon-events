import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, Star, X } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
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

// One dropdown pill carrying the viewer's status, per the Event Page frame
// (VEN-1044) — not a button per status. Closed it reads the current answer
// ("Interested"), open it offers the three statuses plus a clear row.
export function RsvpMenu({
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
  // Offering them the RSVP menu would only produce a failed write.
  const signedIn = data?.signedIn ?? viewerDid !== null
  const rsvp = data?.rsvp
  const status = rsvp?.status ?? null
  // The selected option names the pill. A record whose status token we
  // don't recognize (written by another app) has nothing to show, so the
  // pill keeps its prompt label while the menu still offers to clear it.
  const active = OPTIONS.find((o) => o.status === status)

  async function select(target: RsvpStatus | null) {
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
      track('rsvp submitted', { did, rkey, status: target ?? 'cleared' })
    } catch {
      setError('Could not save your RSVP. Try again.')
    } finally {
      setPending(false)
    }
  }

  // Inert while the status isn't an answer — the read hasn't landed, or it
  // landed degraded. `select` sends the rkey the scan reported, so acting on
  // an entry the scan never confirmed could replace the viewer's existing
  // RSVP with a fresh record. Signed out there is nothing to wait for.
  const unresolved = signedIn && (rsvp === undefined || rsvp.degraded)
  const disabled = !signedIn || unresolved || pending
  // Explained once it won't resolve on its own: either the server said the
  // scan failed, or the round trip itself didn't complete. A first read
  // still in flight is just briefly inert, and react-query keeps the last
  // value through a failed refetch — a menu driven by a usable value must
  // not carry an error line.
  const note =
    error ??
    (unresolved && (rsvp !== undefined || isError)
      ? 'Could not load your RSVP.'
      : null)
  // Something exists to clear: a status, or a foreign record carrying an
  // unrecognized one (its rkey is there even though no option is).
  const clearable = status !== null || (rsvp?.rkey ?? null) !== null

  const ActiveIcon = active?.Icon ?? Star

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-3">
        <DropdownMenu>
          {/* The frame's pill: rounded-full deliberately, where the Riso
              theme squares every other control — the Event Page frame draws
              the RSVP control and the follow pill round. */}
          <DropdownMenuTrigger
            disabled={disabled}
            className="inline-flex h-9 shrink-0 items-center gap-2 rounded-full border bg-background px-4 text-sm font-medium whitespace-nowrap transition-all outline-none hover:bg-accent hover:text-accent-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0"
          >
            <ActiveIcon className="size-4" aria-hidden />
            {active?.label ?? 'RSVP'}
            <ChevronDown className="size-4 opacity-50" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuRadioGroup
              value={status ?? ''}
              onValueChange={(value) => {
                const next = OPTIONS.find((o) => o.status === value)
                // Re-picking the current status is a no-op, not a rewrite.
                if (next && next.status !== status) void select(next.status)
              }}
            >
              {OPTIONS.map(({ status: s, label, Icon }) => (
                <DropdownMenuRadioItem key={s} value={s}>
                  <Icon className="size-4" aria-hidden />
                  {label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            {clearable ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => void select(null)}>
                  Clear RSVP
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        {!signedIn ? (
          <span className="text-sm text-muted-foreground">Sign in to RSVP</span>
        ) : null}
      </div>
      {note ? <span className="text-sm text-destructive">{note}</span> : null}
    </div>
  )
}
