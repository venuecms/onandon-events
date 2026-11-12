import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, Star, X } from 'lucide-react'
import { Button } from '#/components/ui/button'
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
import { hopefulWrite } from '#/lib/curation/optimistic'
import { submitRsvp } from '#/lib/rsvp/functions'
import {
  patchViewerEventState,
  viewerEventStateQuery,
} from '#/lib/viewer/queries'
import { withRsvp } from '#/lib/viewer/state'
import { useTranslate } from '#/lib/i18n/context'
import type { PlainMessageKey } from '#/lib/i18n/messages'
import type { RsvpStatus } from '#/lib/rsvp/types'

// The three statuses, carrying the *key* for each label rather than the words
// (VEN-1096). Module-level, so it is built before any viewer exists and could
// not hold a translated string — the component translates each row as it
// renders it, and `rsvp.label` takes the already-translated word so the pill's
// accessible name matches what is on screen.
const OPTIONS: Array<{
  status: RsvpStatus
  labelKey: PlainMessageKey
  Icon: typeof Check
}> = [
  { status: 'going', labelKey: 'rsvp.going', Icon: Check },
  { status: 'interested', labelKey: 'rsvp.interested', Icon: Star },
  { status: 'notgoing', labelKey: 'rsvp.notGoing', Icon: X },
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
  const t = useTranslate()
  const queryClient = useQueryClient()
  // Fetched here rather than awaited by the route loader, so the page paints
  // without waiting on the viewer's own PDS (VEN-861). CurationButtons asks
  // for the same entry, so the two controls share one request.
  const options = viewerEventStateQuery(viewerDid, { did, rkey })
  const { data, isError, isFetching } = useQuery(options)
  const [pending, setPending] = useState(false)
  // The key, not the sentence, so a language switch retranslates it — see the
  // note in lib/curation/use-save-toggle.ts.
  const [errorKey, setErrorKey] = useState<PlainMessageKey | null>(null)
  // The in-flight selection's label, painted immediately and local to this
  // menu (VEN-1047): the shared entry moves only once the server confirms.
  // Status only — a fuller hope would carry fields (an rkey, a degraded
  // flag) that nothing renders and someone could mistake for facts.
  const [hope, setHope] = useState<{ status: RsvpStatus | null } | null>(null)

  // The server's answer wins over the root loader's: getCurrentUser is the
  // cheap KV read that can outlive a dead OAuth grant, so a viewer whose
  // grant has died is signed-in to the header and signed-out to this read.
  // Offering them the RSVP menu would only produce a failed write.
  const signedIn = data?.signedIn ?? viewerDid !== null
  const rsvp = data?.rsvp
  const status = (hope ?? rsvp)?.status ?? null
  // The selected option names the pill. A record whose status token we
  // don't recognize (written by another app) has nothing to show, so the
  // pill keeps its prompt label while the menu still offers to clear it.
  const active = OPTIONS.find((o) => o.status === status)

  async function select(target: RsvpStatus | null) {
    // Re-entry guard instead of a native disabled trigger during the write:
    // Radix returns focus to the trigger when the menu closes, and a
    // disabled element is not focusable — the focus-to-<body> hazard the
    // follow controls document (see FollowButton in venue-actions).
    // `unresolved` already keeps the menu inert until the scan has landed,
    // so `rsvp` is an answer here; the guard is belt and braces.
    if (pending || rsvp === undefined) return
    setPending(true)
    setErrorKey(null)
    try {
      // The hope is local to this menu; the shared entry (which
      // CurationButtons also reads) moves only on the server's answer. A
      // failed write therefore cannot overwrite the entry with a click-time
      // snapshot — losing a newer rkey that way is how a next click would
      // mint a duplicate record (VEN-845).
      const result = await hopefulWrite({
        next: { status: target },
        paint: setHope,
        submit: () =>
          submitRsvp({
            data: {
              did,
              rkey,
              status: target,
              // A revisit paints the cached entry and reconverges behind it,
              // so while that read is in flight the key on screen may
              // already be wrong — the viewer could have RSVP'd in another
              // client since. Reported as unknown (undefined) rather than
              // trusted, so the server rescans instead of creating a second
              // record (VEN-845).
              knownRkey: isFetching ? undefined : rsvp.rkey,
            },
          }),
        // Into the shared entry, not local state: CurationButtons reads the
        // same one, and the patch leaves its half of the state alone.
        confirm: (value) =>
          patchViewerEventState(queryClient, options.queryKey, (prev) =>
            withRsvp(prev, value),
          ),
      })
      if (result.ok) {
        track('rsvp submitted', { did, rkey, status: target ?? 'cleared' })
      } else {
        setErrorKey('rsvp.saveError')
      }
    } catch {
      setErrorKey('rsvp.saveError')
    } finally {
      setPending(false)
    }
  }

  // Inert while the status isn't an answer — the read hasn't landed, or it
  // landed degraded. `select` sends the rkey the scan reported, so acting on
  // an entry the scan never confirmed could replace the viewer's existing
  // RSVP with a fresh record. Signed out there is nothing to wait for.
  const unresolved = signedIn && (rsvp === undefined || rsvp.degraded)
  // Natively disabled only while there is nothing to act on at all; a write
  // in flight keeps the trigger focusable (see the guard in `select`) and
  // reports itself through aria-disabled.
  const inert = !signedIn || unresolved
  const disabled = inert || pending
  // Explained once it won't resolve on its own: either the server said the
  // scan failed, or the round trip itself didn't complete. A first read
  // still in flight is just briefly inert, and react-query keeps the last
  // value through a failed refetch — a menu driven by a usable value must
  // not carry an error line.
  const noteKey =
    errorKey ??
    (unresolved && (rsvp !== undefined || isError) ? 'rsvp.loadError' : null)
  const note = noteKey === null ? null : t(noteKey)
  // Something exists to clear. Every producer sets a status and its rkey
  // together, so the rkey alone covers both a recognized status and a
  // foreign record carrying an unrecognized one.
  const clearable = rsvp != null && rsvp.rkey != null
  const ActiveIcon = active?.Icon

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-3">
        <DropdownMenu>
          {/* The real Button via asChild, so the pill keeps the outline
              variant's full treatment (dark mode included) and the `pill`
              size next to the follow/save pair using the same tokens. The
              accessible name says whose status this is — the visible label
              alone would announce just "Interested". */}
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="pill"
              disabled={inert}
              aria-disabled={disabled}
              aria-label={
                active
                  ? t('rsvp.label', { status: t(active.labelKey) })
                  : t('rsvp.rsvp')
              }
            >
              {ActiveIcon ? (
                <ActiveIcon className="size-4" aria-hidden />
              ) : null}
              {active ? t(active.labelKey) : t('rsvp.rsvp')}
              <ChevronDown className="size-4 opacity-50" aria-hidden />
            </Button>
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
              {OPTIONS.map(({ status: s, labelKey, Icon }) => (
                <DropdownMenuRadioItem key={s} value={s}>
                  <Icon className="size-4" aria-hidden />
                  {t(labelKey)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            {clearable ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => void select(null)}>
                  {t('rsvp.clear')}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        {!signedIn ? (
          <span className="text-sm text-muted-foreground">
            {t('rsvp.signIn')}
          </span>
        ) : null}
      </div>
      {note ? <span className="text-sm text-destructive">{note}</span> : null}
    </div>
  )
}
