import { useState } from 'react'
import { Bookmark, UserPlus } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { submitFollow, submitSave } from '#/lib/curation/functions'
import type { ViewerCurationState } from '#/lib/curation/types'

// Save-this-event and follow-this-venue toggles for the event detail page.
// Both are optimistic-free: state flips only after the server confirms, same
// as RsvpButtons, so a failed PDS write can't leave phantom curation state.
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
  const [following, setFollowing] = useState(initial.following)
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

  async function toggleFollow() {
    setPending(true)
    setError(null)
    try {
      const result = await submitFollow({
        data: { did, following: !following },
      })
      setFollowing(result.following)
    } catch {
      setError('Could not update your followed venues. Try again.')
    } finally {
      setPending(false)
    }
  }

  const disabled = !initial.signedIn || pending
  // The follow subject is the publishing repo's DID, which since network
  // discovery may be an aggregator rather than the venue itself — so the
  // label never claims a specific venue name.
  const followLabel = following ? 'Following' : 'Follow venue'

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={saved ? 'default' : 'outline'}
          disabled={disabled}
          aria-pressed={saved}
          onClick={toggleSave}
        >
          <Bookmark
            className={saved ? 'size-4 fill-current' : 'size-4'}
            aria-hidden
          />
          {saved ? 'Saved' : 'Save'}
        </Button>
        <Button
          size="sm"
          variant={following ? 'default' : 'outline'}
          disabled={disabled}
          aria-pressed={following}
          onClick={toggleFollow}
        >
          <UserPlus className="size-4" aria-hidden />
          {followLabel}
        </Button>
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
