import { useState } from 'react'
import { Bookmark } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { FollowVenueButton } from '#/components/venue-actions'
import { submitSave } from '#/lib/curation/functions'
import type { ViewerCurationState } from '#/lib/curation/types'

// Save-this-event toggle plus the shared follow-this-venue toggle for the
// event detail page. Save is optimistic-free: state flips only after the
// server confirms, same as RsvpButtons, so a failed PDS write can't leave
// phantom curation state.
export function CurationButtons({
  did,
  rkey,
  initial,
}: {
  did: string
  rkey: string
  initial: ViewerCurationState
}) {
  const [saved, setSaved] = useState(initial.saved)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function toggleSave() {
    setPending(true)
    setError(null)
    try {
      const result = await submitSave({ data: { did, rkey, saved: !saved } })
      setSaved(result.saved)
    } catch {
      setError('Could not update your saved events. Try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={saved ? 'default' : 'outline'}
          disabled={!initial.signedIn || pending}
          aria-pressed={saved}
          onClick={toggleSave}
        >
          <Bookmark
            className={saved ? 'size-4 fill-current' : 'size-4'}
            aria-hidden
          />
          {saved ? 'Saved' : 'Save'}
        </Button>
        {/* The follow subject is the publishing repo's DID, which since
            network discovery may be an aggregator rather than the venue
            itself — so the label never claims a specific venue name. */}
        <FollowVenueButton
          did={did}
          signedIn={initial.signedIn}
          initialFollowing={initial.following}
          hint={null}
        />
        {!initial.signedIn ? (
          <span className="text-sm text-muted-foreground">
            Sign in to curate your feed
          </span>
        ) : null}
      </div>
      {error ? <span className="text-sm text-destructive">{error}</span> : null}
    </div>
  )
}
