import { useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { BadgeCheck, UserPlus } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { Textarea } from '#/components/ui/textarea'
import { track } from '#/lib/analytics/client'
import { submitFollow } from '#/lib/curation/functions'
import { optimisticWrite } from '#/lib/curation/optimistic'
import { invalidateCuratedFeeds } from '#/lib/curation/queries'
import { submitVenueClaim } from '#/lib/venues/functions'
import { venueProfileQuery } from '#/lib/venues/queries'
import { safeHref } from '#/lib/url'
import { cn } from '#/lib/utils'
import { PRESENCE_FIELD_MAX } from '#/lib/venues/types'
import type { VenuePresence } from '#/lib/venues/types'

// The one follow toggle, used by the venue page (through FollowVenueButton
// below) and composed into CurationButtons on the event page. Like RsvpMenu,
// it paints optimistically and rolls back on a failed PDS write (VEN-1047),
// so the press lands at once and a failure still can't leave phantom follow
// state.
//
// Controlled, because the two callers learn `following` at different times:
// the venue page has it in its loader data, while the event page's copy
// arrives after mount from the per-viewer query (VEN-861) — `unresolved`
// covers that gap, since a toggle that doesn't know the current value would
// re-follow a venue the viewer already follows. `hint` is the signed-out
// helper text; pass null when the surrounding component renders its own.
// `pill` renders the event page's frame shape (the buttonVariants pill
// size, VEN-1044) without the venue page inheriting it.
export function FollowVenueControl({
  did,
  signedIn,
  following,
  onFollowingChange,
  unresolved = false,
  hint = 'Sign in to follow this venue',
  pill = false,
}: {
  did: string
  signedIn: boolean
  following: boolean
  onFollowingChange: (next: boolean) => void
  unresolved?: boolean
  hint?: string | null
  pill?: boolean
}) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function toggleFollow() {
    setPending(true)
    setError(null)
    const result = await optimisticWrite({
      current: following,
      next: !following,
      apply: onFollowingChange,
      submit: async () =>
        (await submitFollow({ data: { did, following: !following } }))
          .following,
    })
    if (result.ok) {
      // Followed venues are half of what For You composes and part of what
      // scopes the activity feed, so both cached feeds are wrong now.
      invalidateCuratedFeeds(queryClient)
      // The one *single-venue* follow control, so the one place a deliberate
      // follow is counted — after the server confirms, because counting the
      // optimistic paint would count every failed PDS write. Onboarding
      // follows a whole pack at once through submitFollowPack, which reports
      // `starter pack followed` instead and never reaches here. Last, after
      // the invalidation this handler owes the viewer.
      track('venue follow toggled', { did, following: result.value })
    } else {
      setError('Could not update your followed venues. Try again.')
    }
    setPending(false)
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size={pill ? 'pill' : 'sm'}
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

// The write behind every in-feed follow control: optimistic with rollback,
// like every set-control (VEN-1047) — see FollowPill for how a rolled-back
// failure is reported.
function useFollowToggle(
  did: string,
  following: boolean,
  onFollowingChange: (did: string, following: boolean) => void,
) {
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)

  async function toggle() {
    setPending(true)
    setFailed(false)
    const result = await optimisticWrite({
      current: following,
      next: !following,
      apply: (value) => onFollowingChange(did, value),
      submit: async () =>
        (await submitFollow({ data: { did, following: !following } }))
          .following,
    })
    if (result.ok) {
      track('venue follow toggled', { did, following: result.value })
    } else {
      setFailed(true)
    }
    setPending(false)
  }

  return { pending, failed, toggle }
}

/**
 * The card-sized follow toggle (VEN-1032): the `FOLLOW` pill the Riso-Style
 * frames put on an event card's venue line, beside the venue name and its
 * verified tick.
 *
 * A pill, in a theme whose radius ladder is square from end to end. That is
 * the frames and not an oversight — they keep exactly three round things
 * (avatars, the icon-only action buttons, and this) — so the corner is
 * written here rather than reached for through `rounded-*`, which resolves
 * to 0 everywhere else by design.
 *
 * Shares submitFollow with FollowVenueControl, and the same rule about when
 * state moves: the pill flips on the press and rolls back if the PDS write
 * fails (VEN-1047), so a failure cannot leave a card claiming a follow that
 * does not exist. What it does *not* share is invalidateCuratedFeeds. The control on
 * an event page is a deliberate visit to one venue and re-composing the feed
 * behind it costs nothing the viewer can see; this one is on a card in the
 * middle of the feed being read, and marking For You stale here would mean
 * the next navigation back to it re-composed the whole page around the new
 * follow — pushing the card the viewer just acted on somewhere else. The
 * caller patches its own cached payload instead, so the pill survives a
 * remount, and the feed picks the venue up on its next natural read.
 *
 * Failure is reported by the pill snapping back to where it was, with the
 * reason on `title`/`aria-describedby`-less hover text: there is no room on
 * a card for a sentence, and the event page's control is where a viewer who
 * wants one gets it. An error that is only a tooltip is a real limitation,
 * which is why the rollback never leaves the pill pretending the write
 * succeeded.
 */
export function FollowPill({
  did,
  subject,
  following,
  onFollowingChange,
  className,
}: {
  did: string
  // What the accessible name calls what this follows, as the object of
  // "Follow …". Only the word "Follow" fits on a card, and a page of pills
  // that all announce "Follow" names none of them — so the phrase carries a
  // subject and the visible text stays short. Same reason VerifiedTick
  // takes a name.
  //
  // Emphatically not "the venue on the line above". `did` is the publishing
  // *repo*, which since network discovery is often an aggregator rather
  // than the venue — CurationButtons has the same note, and solves it by
  // never naming a venue at all. A caller that cannot say whose repo this
  // is has to say something else true (the card says "the publisher of
  // <event>"), not borrow the name beside it.
  subject: string
  following: boolean
  // Stable across renders, please: the card is memoised and this prop is
  // what would defeat it. Callers pass the DID back rather than closing over
  // one, so a single callback serves a whole feed.
  onFollowingChange: (did: string, following: boolean) => void
  className?: string
}) {
  const { pending, failed, toggle } = useFollowToggle(
    did,
    following,
    onFollowingChange,
  )

  return (
    <button
      type="button"
      // `relative` so it paints above the card's stretched link overlay —
      // without it the whole pill is covered by the anchor spanning the card
      // and the click opens the event instead (see EventCard).
      className={cn(
        'relative inline-flex h-[19px] shrink-0 items-center rounded-full border px-2',
        'text-[10px] font-semibold uppercase tracking-[0.08em] transition',
        'aria-disabled:opacity-50',
        following
          ? 'border-foreground bg-foreground text-background'
          : 'border-foreground/40 hover:border-foreground',
        className,
      )}
      aria-pressed={following}
      aria-label={`${following ? 'Unfollow' : 'Follow'} ${subject}`}
      // `aria-disabled` and a guard in the handler, not the `disabled`
      // attribute. A disabled element is not focusable, so disabling the
      // button a keyboard viewer just pressed blurs it to <body> — they
      // lose their place in the feed, and the next Tab starts again at the
      // top of the document. It also takes the card's cover reveal down
      // with it mid-action, since that now runs off focus (see EventCard).
      // The write is idempotent-ish and short, and the guard below is what
      // actually stops a second one.
      aria-disabled={pending}
      onClick={(e) => {
        // The card is one big link; a click on the pill is not a click on
        // the event. Stopping propagation is not enough on its own — the
        // overlay is a sibling, not an ancestor — but it is what keeps a
        // future wrapper from re-navigating.
        e.preventDefault()
        e.stopPropagation()
        if (pending) return
        void toggle()
      }}
      title={
        failed ? 'Could not update your followed venues. Try again.' : undefined
      }
    >
      {/* Trimmed to the cap height: these capitals have no descenders, so a
          whole line box centers them visibly off the middle of the pill. */}
      <span className="block [text-box:trim-both_cap_alphabetic]">
        {following ? 'Following' : 'Follow'}
      </span>
    </button>
  )
}

// The discovery rail's follow control: the same write as FollowPill, at the size
// the Follow Suggestions frame draws it, where there is room for a real button.
// `aria-disabled` rather than `disabled` for the reason FollowPill gives.
export function FollowButton({
  did,
  subject,
  following,
  onFollowingChange,
}: {
  did: string
  subject: string
  following: boolean
  onFollowingChange: (did: string, following: boolean) => void
}) {
  const { pending, failed, toggle } = useFollowToggle(
    did,
    following,
    onFollowingChange,
  )

  return (
    <Button
      variant={following ? 'default' : 'outline'}
      className={cn(
        'rounded-none border border-foreground text-base font-bold shadow-none aria-disabled:opacity-50',
        !following && 'bg-transparent',
      )}
      aria-pressed={following}
      aria-label={`${following ? 'Unfollow' : 'Follow'} ${subject}`}
      aria-disabled={pending}
      onClick={() => {
        if (pending) return
        void toggle()
      }}
      title={
        failed ? 'Could not update your followed venues. Try again.' : undefined
      }
    >
      {following ? 'Following' : 'Follow'}
    </Button>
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
