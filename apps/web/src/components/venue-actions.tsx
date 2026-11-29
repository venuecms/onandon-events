import { useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { BadgeCheck, UserPlus } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { Textarea } from '#/components/ui/textarea'
import { track } from '#/lib/analytics/client'
import { submitFollow } from '#/lib/curation/api'
import { hopefulWrite } from '#/lib/curation/optimistic'
import { invalidateCuratedFeeds } from '#/lib/curation/queries'
import { submitVenueClaim } from '#/lib/venues/api'
import { venueProfileQuery } from '#/lib/venues/queries'
import { safeHref } from '#/lib/url'
import { cn } from '#/lib/utils'
import { PRESENCE_FIELD_MAX } from '#/lib/venues/types'
import type { PlainMessageKey } from '#/lib/i18n/messages'
import type { VenuePresence } from '#/lib/venues/types'
import { useTranslate } from '#/lib/i18n/context'

// `onFollowingChange` fires only after the server confirms; the rail's callback
// invalidates For You.
function useFollowToggle(
  did: string,
  following: boolean,
  onFollowingChange: (did: string, following: boolean) => void,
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
          (await submitFollow({ did, following: !following })).following,
        confirm: (value) => onFollowingChange(did, value),
      })
      if (result.ok) {
        onConfirmed?.(result.value)
        // Counted after the server confirms, or every failed PDS write would
        // count.
        track('venue follow toggled', { did, following: result.value })
      } else {
        setFailed(true)
      }
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }

  return { pending, failed, toggle, following: hope ?? following }
}

// Controlled: `unresolved` stops a toggle that doesn't know the value
// re-following a followed venue.
export function FollowVenueControl({
  did,
  signedIn,
  following,
  onFollowingChange,
  unresolved = false,
  // `undefined` uses the default hint; `null` means the caller renders its own.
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
          // "this venue", never a name: `did` is the publishing repo, often an
          // aggregator.
          aria-label={
            shown ? t('venue.followingThisVenue') : t('venue.followThisVenue')
          }
          onClick={toggle}
        >
          <UserPlus className="size-4" aria-hidden />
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

// No invalidateCuratedFeeds: it would re-compose the feed beside it. The caller
// patches its own payload.
export function FollowButton({
  did,
  subject,
  following,
  onFollowingChange,
}: {
  did: string
  subject: string
  following: boolean
  // Must be stable: the rows are memoised on it.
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
      // Not `disabled`: that blurs the pressed button to <body>. The handler's
      // guard stops a second write.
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

// Keyed by DID: the router reuses this across param-only navigations.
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
  const [errorKey, setErrorKey] = useState<PlainMessageKey | null>(null)

  const claimed = initialPresence !== null
  const allBlank = !name.trim() && !description.trim() && !url.trim()

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (url.trim() && !safeHref(url.trim())) {
      setErrorKey('venue.linkMustBeHttp')
      return
    }
    setPending(true)
    setErrorKey(null)
    try {
      const saved = await submitVenueClaim({ did, name, description, url })
      // Patched, not refetched: fetchVenueProfile is CDN-cached and could
      // answer with the pre-claim presence.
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
    // Discard unsaved edits, or they reappear the next time the editor opens.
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
        {/* An all-blank claim would un-claim the page, which the server
            rejects. */}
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
