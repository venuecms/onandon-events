import { Bookmark } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { FollowVenueButton } from '#/components/venue-actions'
import { useSaveToggle } from '#/lib/curation/use-save-toggle'
import type { ViewerCurationState } from '#/lib/curation/types'

// Save-this-event toggle plus the shared follow-this-venue toggle for the
// event detail page. The save state machine is shared with the activity
// feed's star (useSaveToggle).
export function CurationButtons({
  did,
  rkey,
  initial,
}: {
  did: string
  rkey: string
  initial: ViewerCurationState
}) {
  const {
    saved,
    pending,
    error,
    toggle: toggleSave,
  } = useSaveToggle(did, rkey, initial.saved)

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
