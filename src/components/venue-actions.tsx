import { useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { BadgeCheck, UserPlus } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { Textarea } from '#/components/ui/textarea'
import { track } from '#/lib/analytics/client'
import { submitFollow } from '#/lib/curation/functions'
import { hopefulWrite } from '#/lib/curation/optimistic'
import { invalidateCuratedFeeds } from '#/lib/curation/queries'
import { submitVenueClaim } from '#/lib/venues/functions'
import { venueProfileQuery } from '#/lib/venues/queries'
import { safeHref } from '#/lib/url'
import { cn } from '#/lib/utils'
import { PRESENCE_FIELD_MAX } from '#/lib/venues/types'
import type { VenuePresence } from '#/lib/venues/types'

// The write behind every follow control: a component-local hope paints the
// press at once, while `onFollowingChange` — and with it every shared copy
// of the flag — still fires only after the server confirms, exactly as it
// always did (VEN-1047). That ordering is load-bearing for the in-feed
// callers: their change callback runs patchFollowedVenues, which ends in a
// real For You/activity invalidation, and firing it before the PDS write
// landed would recompose the feed around a follow that may not exist yet
// (and pay the app's heaviest read twice per click). A failed write just
// drops the hope, so the control snaps back; see FollowPill for how that
// failure is reported on a card.
//
// Callers render the returned `following`, not their own copy — that is
// where the hope lives.
function useFollowToggle(
  did: string,
  following: boolean,
  onFollowingChange: (did: string, following: boolean) => void,
  // The event/venue page's post-confirmation invalidation; the in-feed
  // pills deliberately pass nothing (see FollowPill on why marking For You
  // stale mid-read would move the card under the cursor).
  onConfirmed?: (following: boolean) => void,
) {
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [hope, setHope] = useState<boolean | null>(null)

  async function toggle() {
    if (pending) return
    setPending(true)
    setFailed(false)
    try {
      const result = await hopefulWrite({
        next: !following,
        paint: setHope,
        submit: async () =>
          (await submitFollow({ data: { did, following: !following } }))
            .following,
        confirm: (value) => onFollowingChange(did, value),
      })
      if (result.ok) {
        onConfirmed?.(result.value)
        // One place a deliberate follow is counted — after the server
        // confirms, because counting the hope would count every failed PDS
        // write. Onboarding follows a whole pack at once through
        // submitFollowPack, which reports `starter pack followed` instead
        // and never reaches here. Last, after the invalidation this handler
        // owes the viewer.
        track('venue follow toggled', { did, following: result.value })
      } else {
        setFailed(true)
      }
    } catch {
      // A throwing confirm commit: the write landed but the paint-back
      // didn't; the next read repairs the flag.
      setFailed(true)
    } finally {
      setPending(false)
    }
  }

  return { pending, failed, toggle, following: hope ?? following }
}

// The one follow toggle, used by the venue page (through FollowVenueButton
// below) and composed into CurationButtons on the event page. Optimistic
// through useFollowToggle's hope, with the confirmed flag still moving only
// on the server's answer.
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
  const {
    pending,
    failed,
    toggle,
    following: shown,
  } = useFollowToggle(
    did,
    following,
    (_did, next) => onFollowingChange(next),
    // Followed venues are half of what For You composes and part of what
    // scopes the activity feed, so both cached feeds are wrong once a
    // follow is confirmed.
    () => invalidateCuratedFeeds(queryClient),
  )

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size={pill ? 'pill' : 'sm'}
          variant={shown ? 'default' : 'outline'}
          disabled={!signedIn || unresolved || pending}
          aria-pressed={shown}
          // The subject the visible text drops, kept for assistive tech —
          // the same split FollowPill and FollowButton make on a card. It
          // matters most where the page's own words give out: the event
          // page's credit falls back to "Venue page" when neither the
          // sidecar nor the appview names the publisher, and a lone "Follow"
          // beside that announces nothing.
          //
          // "this venue", never the venue's name: `did` is the publishing
          // *repo*, which since network discovery is often an aggregator
          // rather than the venue, so a name here would claim more than the
          // button knows (the note in CurationButtons). Phrased so the
          // visible word is contained in the spoken one in both states —
          // "Following"/"Following this venue", "Follow"/"Follow this venue"
          // — which is what keeps voice control able to match what is on
          // screen (WCAG 2.5.3).
          aria-label={shown ? 'Following this venue' : 'Follow this venue'}
          onClick={toggle}
        >
          <UserPlus className="size-4" aria-hidden />
          {/* "Follow", not "Follow venue" (VEN-1055). Both callers already
              say what is being followed right beside the button — the event
              page's credit line ("Event listed by FRIM via VenueCMS") and
              the venue page's own title — so the noun was repeating the
              sentence the pill sits at the end of. It pairs with "Following"
              the way every other follow control in the app does, and the
              subject it drops is carried by the label above. */}
          {shown ? 'Following' : 'Follow'}
        </Button>
        {!signedIn && hint ? (
          <span className="text-sm text-muted-foreground">{hint}</span>
        ) : null}
      </div>
      {failed ? (
        <span className="text-sm text-destructive">
          Could not update your followed venues. Try again.
        </span>
      ) : null}
    </div>
  )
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
  const {
    pending,
    failed,
    toggle,
    following: shown,
  } = useFollowToggle(did, following, onFollowingChange)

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
        shown
          ? 'border-foreground bg-foreground text-background'
          : 'border-foreground/40 hover:border-foreground',
        className,
      )}
      aria-pressed={shown}
      aria-label={`${shown ? 'Unfollow' : 'Follow'} ${subject}`}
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
        {shown ? 'Following' : 'Follow'}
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
  const {
    pending,
    failed,
    toggle,
    following: shown,
  } = useFollowToggle(did, following, onFollowingChange)

  return (
    <Button
      variant={shown ? 'default' : 'outline'}
      className={cn(
        'rounded-none border border-foreground text-base font-bold shadow-none aria-disabled:opacity-50',
        !shown && 'bg-transparent',
      )}
      aria-pressed={shown}
      aria-label={`${shown ? 'Unfollow' : 'Follow'} ${subject}`}
      aria-disabled={pending}
      onClick={() => {
        if (pending) return
        void toggle()
      }}
      title={
        failed ? 'Could not update your followed venues. Try again.' : undefined
      }
    >
      {shown ? 'Following' : 'Follow'}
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
