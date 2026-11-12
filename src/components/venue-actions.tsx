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

// The write behind every follow control: a component-local hope paints the press
// at once, while `onFollowingChange` fires only after the server confirms. That
// ordering is load-bearing for the rail, whose callback ends in a real For You
// invalidation. A failed write drops the hope, so the control snaps back.
// Callers render the returned `following`, not their own copy — that is where the
// hope lives.
function useFollowToggle(
  did: string,
  following: boolean,
  onFollowingChange: (did: string, following: boolean) => void,
  // The event/venue page's post-confirmation invalidation; the rail's button
  // deliberately passes nothing.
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
        // One place a deliberate follow is counted, after the server confirms, because
        // counting the hope would count every failed PDS write. Onboarding reports
        // `starter pack followed` instead and never reaches here.
        track('venue follow toggled', { did, following: result.value })
      } else {
        setFailed(true)
      }
    } catch {
      // A throwing confirm commit: the write landed but the paint-back didn't; the next
      // read repairs the flag.
      setFailed(true)
    } finally {
      setPending(false)
    }
  }

  return { pending, failed, toggle, following: hope ?? following }
}

// The one follow toggle, used by the venue page and composed into
// CurationButtons on the event page.
// Controlled, because the two callers learn `following` at different times: the
// venue page has it in loader data where the event page's arrives after mount —
// `unresolved` covers that gap, since a toggle that doesn't know the current
// value would re-follow a venue the viewer already follows.
// `pill` renders the event page's frame shape without the venue page inheriting
// it. `hint` is the signed-out helper text; pass null to render your own.
export function FollowVenueControl({
  did,
  signedIn,
  following,
  onFollowingChange,
  unresolved = false,
  // `undefined` means "use the default hint", `null` means "the caller renders its
  // own". It used to be a default parameter holding the English words, which a
  // translated default cannot be — a default is evaluated before `t` exists here.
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
    // Followed venues are half of what For You composes and part of what scopes the
    // activity feed, so both cached feeds are wrong once a follow is confirmed.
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
          // The subject the visible text drops, kept for assistive tech: it matters most
          // where the page's own words give out — the credit falls back to "Venue page",
          // and a lone "Follow" beside that announces nothing.
          // "this venue", never the venue's name: `did` is the publishing *repo*, often an
          // aggregator rather than the venue. Phrased so the visible word is contained in
          // the spoken one in both states, which keeps voice control able to match it.
          aria-label={
            shown ? t('venue.followingThisVenue') : t('venue.followThisVenue')
          }
          onClick={toggle}
        >
          <UserPlus className="size-4" aria-hidden />
          {/* "Follow", not "Follow venue": both callers put the button in a
              row that is already about the publisher, so the noun was naming
              the row it sits in. The accessible label stays "this venue"
              rather than borrowing a name from the sentence beside it. */}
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
 * The discovery rail's follow control: the same write as FollowVenueControl, at
 * the size the Follow Suggestions frame draws it.
 *
 * What it does *not* share is invalidateCuratedFeeds. This one sits beside the
 * feed being read, and marking For You stale here would re-compose the whole
 * page around the new follow on the next navigation back — moving what the
 * viewer was looking at. The caller patches its own cached payload instead.
 *
 * Failure is reported by the button snapping back, with the reason on hover
 * text: there is no room in the rail for a sentence.
 */
export function FollowButton({
  did,
  subject,
  following,
  onFollowingChange,
}: {
  did: string
  // What the accessible name calls what this follows. Only the word "Follow" fits
  // in the rail, and a column of buttons that all announce "Follow" names none of
  // them. Same reason VerifiedTick takes a name.
  // `did` is the publishing *repo*, often an aggregator rather than the venue, so a
  // caller that cannot say whose repo this is has to say something else true
  // rather than borrow a name beside it.
  subject: string
  following: boolean
  // Stable across renders: the rows are memoised and this prop is what would defeat
  // it. Callers pass the DID back rather than closing over one.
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
      // `aria-disabled` and a guard in the handler, not the `disabled` attribute: a
      // disabled element is not focusable, so disabling the button a keyboard viewer
      // just pressed blurs it to <body> and the next Tab starts at the top of the
      // document. The guard below is what actually stops a second write.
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

// Its `following` comes from the route loader, so this owns the confirmed value
// afterwards. Keyed by DID — the router reuses the component across param-only
// navigations, and one venue's follow state must not carry onto another's page.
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
    // Mirror the server's validation locally, so its human-readable messages stay on
    // the server and anything reaching the catch below is an infrastructure failure.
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
      // CDN-cached,
      // so a refetch can be answered from the edge with the pre-claim presence and the
      // owner would watch their own edit vanish. A patch rather than a replace, since
      // `profile` is the appview's own record and a claim cannot touch it.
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
    // Discard typed-but-unsaved edits; otherwise they silently reappear the next time
    // the editor opens and can be saved by accident.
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
