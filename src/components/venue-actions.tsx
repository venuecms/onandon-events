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
import type { PlainMessageKey } from '#/lib/i18n/messages'
import type { VenuePresence } from '#/lib/venues/types'
import { useTranslate } from '#/lib/i18n/context'

// The write behind every follow control: a component-local hope paints the
// press at once, while `onFollowingChange` — and with it every shared copy
// of the flag — still fires only after the server confirms, exactly as it
// always did (VEN-1047). That ordering is load-bearing for the in-feed
// caller: the discovery rail's change callback runs patchFollowedVenues,
// which ends in a real For You/activity invalidation, and firing it before
// the PDS write landed would recompose the feed around a follow that may not
// exist yet (and pay the app's heaviest read twice per click). A failed
// write just drops the hope, so the control snaps back.
//
// Callers render the returned `following`, not their own copy — that is
// where the hope lives.
function useFollowToggle(
  did: string,
  following: boolean,
  onFollowingChange: (did: string, following: boolean) => void,
  // The event/venue page's post-confirmation invalidation; the rail's
  // button deliberately passes nothing (see FollowButton on why marking For
  // You stale mid-read would move the page under the cursor).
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
  // `undefined` means "use the default hint", `null` means "the caller
  // renders its own" (VEN-1096). It used to be a default parameter holding
  // the English words, which a translated default cannot be — a default is
  // evaluated before `t` exists in this scope. The two absent-ish values are
  // what keep `hint={null}` meaning what it meant.
  hint,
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
  const t = useTranslate()
  const hintText = hint === undefined ? t('venue.signInToFollow') : hint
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
          // the same split FollowButton makes in the rail. It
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
          aria-label={
            shown ? t('venue.followingThisVenue') : t('venue.followThisVenue')
          }
          onClick={toggle}
        >
          <UserPlus className="size-4" aria-hidden />
          {/* "Follow", not "Follow venue" (VEN-1055). Both callers put the
              button in a row that is already about the publisher — the event
              page's credit sentence, the venue page's own title — so the
              noun was naming the row it sits in. Note what that does *not*
              say: the credit's names are the site and the account, and this
              follows the repo, which may be either; that is why the label
              above stays "this venue" instead of borrowing a name from the
              sentence beside it. It pairs with "Following" the way every
              other follow control in the app does. */}
          {shown ? t('venue.following') : t('venue.follow')}
        </Button>
        {!signedIn && hintText ? (
          <span className="text-sm text-muted-foreground">{hintText}</span>
        ) : null}
      </div>
      {failed ? (
        <span className="text-sm text-destructive">
          {t('venue.followError')}
        </span>
      ) : null}
    </div>
  )
}

/**
 * The discovery rail's follow control: the same write as
 * FollowVenueControl, at the size the Follow Suggestions frame draws it.
 *
 * The one in-feed follow left. Event cards carried a `FOLLOW` pill of their
 * own from VEN-1032 until VEN-1055 took it off — in For You, a card is a
 * card *because* its publisher is already followed, so the pill mostly
 * offered a thing that was already done. Here the opposite is true: every
 * row in the rail is a venue the viewer does not follow yet.
 *
 * Shares submitFollow with FollowVenueControl, and the same rule about when
 * state moves: it flips on the press and rolls back if the PDS write fails
 * (VEN-1047), so a failure cannot leave a row claiming a follow that does
 * not exist. What it does *not* share is invalidateCuratedFeeds. The control
 * on an event page is a deliberate visit to one venue and re-composing the
 * feed behind it costs nothing the viewer can see; this one sits beside the
 * feed being read, and marking For You stale here would mean the next
 * navigation back re-composed the whole page around the new follow — moving
 * what the viewer was looking at. The caller patches its own cached payload
 * instead, so the row survives a remount, and the feed picks the venue up on
 * its next natural read.
 *
 * Failure is reported by the button snapping back to where it was, with the
 * reason on hover text: there is no room in the rail for a sentence, and the
 * venue page's control is where a viewer who wants one gets it. An error that
 * is only a tooltip is a real limitation, which is why the rollback never
 * leaves the button pretending the write succeeded.
 */
export function FollowButton({
  did,
  subject,
  following,
  onFollowingChange,
}: {
  did: string
  // What the accessible name calls what this follows, as the object of
  // "Follow …". Only the word "Follow" fits in the rail, and a column of
  // buttons that all announce "Follow" names none of them — so the phrase
  // carries a subject and the visible text stays short. Same reason
  // VerifiedTick takes a name.
  //
  // `did` is the publishing *repo*, which since network discovery is often
  // an aggregator rather than the venue — CurationButtons has the same note,
  // and solves it by never naming a venue at all. A caller that cannot say
  // whose repo this is has to say something else true, not borrow a name
  // beside it.
  subject: string
  following: boolean
  // Stable across renders, please: the rows are memoised and this prop is
  // what would defeat it. Callers pass the DID back rather than closing over
  // one, so a single callback serves the whole rail.
  onFollowingChange: (did: string, following: boolean) => void
}) {
  const t = useTranslate()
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
      aria-label={
        shown
          ? t('venue.unfollowAction', { subject })
          : t('venue.followAction', { subject })
      }
      // `aria-disabled` and a guard in the handler, not the `disabled`
      // attribute. A disabled element is not focusable, so disabling the
      // button a keyboard viewer just pressed blurs it to <body> — they lose
      // their place on the page, and the next Tab starts again at the top of
      // the document. The write is idempotent-ish and short, and the guard
      // below is what actually stops a second one.
      aria-disabled={pending}
      onClick={() => {
        if (pending) return
        void toggle()
      }}
      title={failed ? t('venue.followError') : undefined}
    >
      {shown ? t('venue.following') : t('venue.follow')}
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
  const t = useTranslate()
  const router = useRouter()
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(initialPresence?.name ?? '')
  const [description, setDescription] = useState(
    initialPresence?.description ?? '',
  )
  const [url, setUrl] = useState(initialPresence?.url ?? '')
  const [pending, setPending] = useState(false)
  // The key, not the sentence — see lib/curation/use-save-toggle.ts.
  const [errorKey, setErrorKey] = useState<PlainMessageKey | null>(null)

  const claimed = initialPresence !== null
  const allBlank = !name.trim() && !description.trim() && !url.trim()

  async function save(e: React.FormEvent) {
    e.preventDefault()
    // Mirror the server's validation locally so its human-readable messages
    // stay on the server and anything that reaches the catch below is an
    // infrastructure failure, not something to echo verbatim.
    if (url.trim() && !safeHref(url.trim())) {
      setErrorKey('venue.linkMustBeHttp')
      return
    }
    setPending(true)
    setErrorKey(null)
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
      setErrorKey('venue.saveError')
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
    setErrorKey(null)
    setEditing(false)
  }

  if (!editing) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 p-3">
        <BadgeCheck className="size-4 text-muted-foreground" aria-hidden />
        <span className="text-sm text-muted-foreground">
          {claimed ? t('venue.yoursManage') : t('venue.yoursClaim')}
        </span>
        <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
          {claimed ? t('venue.editPage') : t('venue.claimThis')}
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
        <span className="text-muted-foreground">{t('venue.nameLabel')}</span>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={PRESENCE_FIELD_MAX.name}
          placeholder={t('venue.namePlaceholder')}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">{t('venue.aboutLabel')}</span>
        <Textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={PRESENCE_FIELD_MAX.description}
          rows={3}
          placeholder={t('venue.aboutPlaceholder')}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">{t('venue.linkLabel')}</span>
        <Input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          maxLength={PRESENCE_FIELD_MAX.url}
          placeholder={t('venue.linkPlaceholder')}
          inputMode="url"
        />
      </label>
      <div className="flex items-center gap-2">
        {/* An all-blank claim is rejected server-side (it would un-claim the
            page); disabling here explains that before a round trip. */}
        <Button size="sm" type="submit" disabled={pending || allBlank}>
          {claimed ? t('curation.save') : t('venue.claimVenue')}
        </Button>
        <Button
          size="sm"
          type="button"
          variant="ghost"
          disabled={pending}
          onClick={cancel}
        >
          {t('common.cancel')}
        </Button>
        {allBlank ? (
          <span className="text-sm text-muted-foreground">
            {t('venue.claimEmpty')}
          </span>
        ) : null}
      </div>
      {errorKey ? (
        <span className="text-sm text-destructive">{t(errorKey)}</span>
      ) : null}
    </form>
  )
}
