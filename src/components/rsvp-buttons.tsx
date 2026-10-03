import { useState } from 'react'
import { Check, Star, X } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { submitRsvp } from '#/lib/rsvp/functions'
import type { RsvpStatus, ViewerRsvpState } from '#/lib/rsvp/types'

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
  initial,
}: {
  did: string
  rkey: string
  initial: ViewerRsvpState
}) {
  const [status, setStatus] = useState<RsvpStatus | null>(initial.status)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function select(next: RsvpStatus) {
    // Clicking the active status toggles the RSVP off.
    const target = status === next ? null : next
    setPending(true)
    setError(null)
    try {
      const result = await submitRsvp({ data: { did, rkey, status: target } })
      setStatus(result.status)
    } catch {
      setError('Could not save your RSVP. Try again.')
    } finally {
      setPending(false)
    }
  }

  const disabled = !initial.signedIn || pending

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
        {!initial.signedIn ? (
          <span className="text-sm text-muted-foreground">Sign in to RSVP</span>
        ) : null}
      </div>
      {error ? <span className="text-sm text-destructive">{error}</span> : null}
    </div>
  )
}
