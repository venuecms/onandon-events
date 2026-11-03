import { useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { BadgeCheck, UserPlus } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { Textarea } from '#/components/ui/textarea'
import { track } from '#/lib/analytics/client'
import { submitFollow } from '#/lib/curation/functions'
import { invalidateCuratedFeeds } from '#/lib/curation/queries'
import { submitVenueClaim } from '#/lib/venues/functions'
import { venueProfileQuery } from '#/lib/venues/queries'
import { safeHref } from '#/lib/url'
import { PRESENCE_FIELD_MAX } from '#/lib/venues/types'
import type { VenuePresence } from '#/lib/venues/types'

// The one follow toggle, used by the venue page (through FollowVenueButton
// below) and composed into CurationButtons on the event page. Like
// RsvpButtons, state flips only after the server confirms, so a failed PDS
// write can't leave phantom follow state.
//
// Controlled, because the two callers learn `following` at different times:
// the venue page has it in its loader data, while the event page's copy
// arrives after mount from the per-viewer query (VEN-861) — `unresolved`
// covers that gap, since a toggle that doesn't know the current value would
// re-follow a venue the viewer already follows. `hint` is the signed-out
// helper text; pass null when the surrounding component renders its own.
export function FollowVenueControl({
  did,
  signedIn,
  following,
  onFollowingChange,
  unresolved = false,
  hint = 'Sign in to follow this venue',
}: {
  did: string
  signedIn: boolean
  following: boolean
  onFollowingChange: (next: boolean) => void
  unresolved?: boolean
  hint?: string | null
}) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function toggleFollow() {
    setPending(true)
    setError(null)
    try {
      const result = await submitFollow({
        data: { did, following: !following },
      })
      onFollowingChange(result.following)
      // Followed venues are half of what For You composes and part of what
      // scopes the activity feed, so both cached feeds are wrong now.
      invalidateCuratedFeeds(queryClient)
      // The one *single-venue* follow control, so the one place a deliberate
      // follow is counted — after the server confirms, for the same reason
      // the toggle itself waits for it. Onboarding follows a whole pack at
      // once through submitFollowPack, which reports `starter pack followed`
      // instead and never reaches here. Last, after the invalidation this
      // handler owes the viewer.
      track('venue follow toggled', { did, following: result.following })
    } catch {
      setError('Could not update your followed venues. Try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={following ? 'default' : 'outline'}
          disabled={!signedIn || unresolved || pending}
          aria-pressed={following}
          onClick={toggleFollow}
        >
          <UserPlus className="size-4" aria-hidden />
          {following ? 'Following' : 'Follow venue'}
        </Button>
        {!signedIn && hint ? (
          <span className="text-sm text-muted-foreground">{hint}</span>
        ) : null}
      </div>
      {error ? <span className="text-sm text-destructive">{error}</span> : null}
    </div>
  )
}

// The venue page's follow toggle: its `following` comes from the route
// loader, so this owns the confirmed value afterwards. Key it by DID — the
// router reuses the component across param-only navigations, and one
// venue's follow state must not carry onto another's page.
export function FollowVenueButton({
  did,
  signedIn,
  initialFollowing,
  hint,
}: {
  did: string
  signedIn: boolean
  initialFollowing: boolean
  hint?: string | null
}) {
  const [following, setFollowing] = useState(initialFollowing)
  return (
    <FollowVenueControl
      did={did}
      signedIn={signedIn}
      following={following}
      onFollowingChange={setFollowing}
      hint={hint}
    />
  )
}

// Shown only to the venue account itself (session DID === page DID).
// Claiming writes the self-declared presence record; re-submitting is an
// upsert, so the same form serves first claim and later edits. The page
// header renders from the venue profile query, so a successful save writes
// into that query rather than keeping a second copy of the presence here.
export function VenueClaimForm({
  did,
  initialPresence,
}: {
  did: string
  initialPresence: VenuePresence | null
}) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(initialPresence?.name ?? '')
  const [description, setDescription] = useState(
    initialPresence?.description ?? '',
  )
  const [url, setUrl] = useState(initialPresence?.url ?? '')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const claimed = initialPresence !== null
  const allBlank = !name.trim() && !description.trim() && !url.trim()

  async function save(e: React.FormEvent) {
    e.preventDefault()
    // Mirror the server's validation locally so its human-readable messages
    // stay on the server and anything that reaches the catch below is an
    // infrastructure failure, not something to echo verbatim.
    if (url.trim() && !safeHref(url.trim())) {
      setError('The link must be an http(s) URL.')
      return
    }
    setPending(true)
    setError(null)
    try {
      const saved = await submitVenueClaim({
        data: { did, name, description, url },
      })
      // Written into the query, not refetched: fetchVenueProfile is publicly
      // CDN-cached, so a refetch here can be answered from the edge with the
      // pre-claim presence for the rest of the window — the owner would save
      // and watch their own edit vanish. The write's own return value is the
      // authoritative read-your-writes (VEN-862). A patch rather than a
      // replace, because `profile` is the appview's own record and a claim
      // cannot touch it — but it carries every field a claim *can* change,
      // so the header can never be left titled from a superseded value.
      queryClient.setQueryData(venueProfileQuery(did).queryKey, (prev) =>
        prev ? { ...prev, known: true, ...saved } : prev,
      )
      await router.invalidate()
      setName(name.trim())
      setDescription(description.trim())
      setUrl(url.trim())
      setEditing(false)
    } catch {
      setError('Could not save your venue page. Try again.')
    } finally {
      setPending(false)
    }
  }

  function cancel() {
    // Discard typed-but-unsaved edits; otherwise they silently reappear the
    // next time the editor opens and can be saved by accident.
    setName(initialPresence?.name ?? '')
    setDescription(initialPresence?.description ?? '')
    setUrl(initialPresence?.url ?? '')
    setError(null)
    setEditing(false)
  }

  if (!editing) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 p-3">
        <BadgeCheck className="size-4 text-muted-foreground" aria-hidden />
        <span className="text-sm text-muted-foreground">
          {claimed
            ? 'This is your venue — you manage this page.'
            : 'This is your account. Claim this page to introduce your venue.'}
        </span>
        <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
          {claimed ? 'Edit venue page' : 'Claim this venue'}
        </Button>
      </div>
    )
  }

  return (
    <form
      onSubmit={save}
      className="flex max-w-md flex-col gap-3 rounded-lg border border-border/60 p-4"
    >
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">Venue name</span>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={PRESENCE_FIELD_MAX.name}
          placeholder="How the venue presents itself"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">About</span>
        <Textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={PRESENCE_FIELD_MAX.description}
          rows={3}
          placeholder="A short introduction"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">Link</span>
        <Input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          maxLength={PRESENCE_FIELD_MAX.url}
          placeholder="https://…"
          inputMode="url"
        />
      </label>
      <div className="flex items-center gap-2">
        {/* An all-blank claim is rejected server-side (it would un-claim the
            page); disabling here explains that before a round trip. */}
        <Button size="sm" type="submit" disabled={pending || allBlank}>
          {claimed ? 'Save' : 'Claim venue'}
        </Button>
        <Button
          size="sm"
          type="button"
          variant="ghost"
          disabled={pending}
          onClick={cancel}
        >
          Cancel
        </Button>
        {allBlank ? (
          <span className="text-sm text-muted-foreground">
            Add a name, about, or link.
          </span>
        ) : null}
      </div>
      {error ? <span className="text-sm text-destructive">{error}</span> : null}
    </form>
  )
}
