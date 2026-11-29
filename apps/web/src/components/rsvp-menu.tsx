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
import { submitRsvp } from '#/lib/rsvp/api'
import {
  patchViewerEventState,
  viewerEventStateQuery,
} from '#/lib/viewer/queries'
import { withRsvp } from '#/lib/viewer/state'
import { useTranslate } from '#/lib/i18n/context'
import type { PlainMessageKey } from '#/lib/i18n/messages'
import type { RsvpStatus } from '#/lib/rsvp/types'

const OPTIONS: Array<{
  status: RsvpStatus
  labelKey: PlainMessageKey
  Icon: typeof Check
}> = [
  { status: 'going', labelKey: 'rsvp.going', Icon: Check },
  { status: 'interested', labelKey: 'rsvp.interested', Icon: Star },
  { status: 'notgoing', labelKey: 'rsvp.notGoing', Icon: X },
]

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
  const options = viewerEventStateQuery(viewerDid, { did, rkey })
  const { data, isError, isFetching } = useQuery(options)
  const [pending, setPending] = useState(false)
  // The key, not the sentence, so a language switch retranslates it.
  const [errorKey, setErrorKey] = useState<PlainMessageKey | null>(null)
  const [hope, setHope] = useState<{ status: RsvpStatus | null } | null>(null)

  // The server's answer wins: getCurrentUser can outlive a dead OAuth grant.
  const signedIn = data?.signedIn ?? viewerDid !== null
  const rsvp = data?.rsvp
  const status = (hope ?? rsvp)?.status ?? null
  const active = OPTIONS.find((o) => o.status === status)

  async function select(target: RsvpStatus | null) {
    // A guard, not `disabled`: Radix returns focus to the trigger on close, and
    // a disabled one can't take it.
    if (pending || rsvp === undefined) return
    setPending(true)
    setErrorKey(null)
    try {
      // Only the server's answer moves the shared entry, so a failed write
      // can't lose a newer rkey.
      const result = await hopefulWrite({
        next: { status: target },
        paint: setHope,
        submit: () =>
          submitRsvp({
            did,
            rkey,
            status: target,
            // Unknown while revalidating: the cached rkey may be stale, so the
            // server rescans rather than minting a duplicate.
            knownRkey: isFetching ? undefined : rsvp.rkey,
          }),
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

  // `select` sends the scanned rkey, so acting on an unconfirmed entry could
  // replace an existing RSVP.
  const unresolved = signedIn && (rsvp === undefined || rsvp.degraded)
  const inert = !signedIn || unresolved
  const disabled = inert || pending
  const noteKey =
    errorKey ??
    (unresolved && (rsvp !== undefined || isError) ? 'rsvp.loadError' : null)
  const note = noteKey === null ? null : t(noteKey)
  // The rkey alone also covers a foreign record with an unrecognized status.
  const clearable = rsvp != null && rsvp.rkey != null
  const ActiveIcon = active?.Icon

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-3">
        <DropdownMenu>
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
