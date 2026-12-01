import { useId, useMemo, useRef, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { LoaderCircleIcon, MapPinIcon, Plus, X } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '#/components/ui/dialog'
import { Input } from '#/components/ui/input'
import { Textarea } from '#/components/ui/textarea'
import { BRAND_NAME, COMPANY_NAME, COMPANY_URL } from '#/lib/brand'
import {
  addTag,
  composeInput,
  composeIssue,
  coverPreviewSrc,
  earliestStart,
  editLocation,
  latestStart,
  pickPlace,
  EMPTY_DRAFT,
  removeTag,
  tagsAtCap,
} from '#/lib/events/compose'
import { readCover } from '#/lib/events/cover'
import { createEvent, lookupPlaces } from '#/lib/events/api'
import { useOpenCompose } from '#/components/compose-provider'
import { useTranslate } from '#/lib/i18n/context'
import { EVENT_FIELD_MAX } from '@onandon/events-contracts/primitives'
import type { ComposeOutcome, PlaceLookup } from '#/lib/events/api'
import type { ComposeDraft, ComposeIssue } from '#/lib/events/compose'
import type { CoverFailure } from '#/lib/events/cover'
import type { GeocodedPlace } from '@onandon/events-contracts'
import type { PlainMessageKey } from '#/lib/i18n/messages'
import type { ReactNode } from 'react'

const FIELD_CLASS = 'flex flex-col gap-1.5'
const LABEL_CLASS = 'text-sm font-medium'
// Holds a typed tag, so it must be able to break one (layout-overflow.test.ts).
const CHIP_CLASS =
  'inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-secondary py-0.5 pr-1 pl-2.5 text-xs wrap-anywhere'

const COVER_FAILURE_KEYS = {
  unreadable: 'compose.imageUnreadable',
  tooLarge: 'compose.imageTooLarge',
} as const satisfies Record<CoverFailure, PlainMessageKey>

// `unlistable` comes back as a value, because retrying it unchanged can only fail again.
type PublishFailure = 'write' | Extract<ComposeOutcome, { ok: false }>['reason']

const PUBLISH_FAILURE_KEYS = {
  write: 'compose.failed',
  unlistable: 'compose.tooOld',
} as const satisfies Record<PublishFailure, PlainMessageKey>

const COMPOSE_ISSUE_KEYS = {
  endWithoutStart: 'compose.endWithoutStart',
  endBeforeStart: 'compose.endBeforeStart',
} as const satisfies Record<ComposeIssue, PlainMessageKey>

// `null` is "nothing to show". In-flight is a separate boolean: this is cleared while a superseded request is
// still open, and that one holds the button.
type Lookup =
  null | { state: 'failed' } | { state: 'found'; places: GeocodedPlace[] }

/** Controlled, so every way out (Escape, overlay, Cancel) is the same answer. */
export function AddEventDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useTranslate()
  const router = useRouter()
  const field = useId()
  const [draft, setDraft] = useState<ComposeDraft>(EMPTY_DRAFT)
  const [tagDraft, setTagDraft] = useState('')
  const [coverFailure, setCoverFailure] = useState<CoverFailure | null>(null)
  const [publishing, setPublishing] = useState(false)
  const [reading, setReading] = useState(false)
  const [failure, setFailure] = useState<PublishFailure | null>(null)
  const [lookup, setLookup] = useState<Lookup>(null)
  const [looking, setLooking] = useState(false)
  // Which pick the preview belongs to: re-encodes finish in decode order, so a slower earlier file could win.
  const pick = useRef(0)
  // The same race for the address lookup.
  const ask = useRef(0)
  // The same function that builds the request, so the form and server agree on what is composable.
  const input = composeInput(draft)
  const issue = composeIssue(draft)
  // Up to a megabyte of string; rebuilding it per keystroke hands React a fresh one to compare.
  const preview = useMemo(
    () => (draft.cover ? coverPreviewSrc(draft.cover) : null),
    [draft.cover],
  )
  // Hoisted: layout-overflow.test.ts names this node, since the provider's text rides inside it.
  const pinned = draft.place
    ? t('compose.placePinned', {
        address: draft.place.label,
        lat: draft.place.latitude,
        lng: draft.place.longitude,
      })
    : null

  function edit(patch: Partial<ComposeDraft>) {
    setDraft((current) => ({ ...current, ...patch }))
  }

  function commitTag() {
    if (!tagDraft.trim()) return
    edit({ tags: addTag(draft.tags, tagDraft) })
    setTagDraft('')
  }

  /**
   * One request per press, never per keystroke (Nominatim's usage policy), and never two at once: `looking` is held
   * until the request settles, not until its answer is wanted.
   */
  async function findPlace() {
    const query = draft.location.trim()
    if (!query || looking) return
    const current = ++ask.current
    setLooking(true)
    setLookup(null)
    const outcome = await lookupPlaces({ query }).catch(
      (error: unknown): PlaceLookup => {
        console.error('looking up an address failed', error)
        return { ok: false, reason: 'unavailable' }
      },
    )
    setLooking(false)
    // See clearLookup.
    if (current !== ask.current) return
    if (!outcome.ok) {
      // The pin stays: an outage says nothing about the place the viewer already confirmed.
      setLookup({ state: 'failed' })
      return
    }
    // The previous pin goes too, or "Pinned to …" sits over "No address found." and publishes stale coordinates.
    edit({ place: null })
    setLookup({ state: 'found', places: outcome.places })
  }

  // Every end of a lookup bumps `ask`, so a late answer cannot repaint candidates.
  function clearLookup() {
    ask.current += 1
    setLookup(null)
  }

  function choosePlace(place: GeocodedPlace) {
    setDraft((current) => pickPlace(current, place))
    clearLookup()
  }

  function typeLocation(location: string) {
    setDraft((current) => editLocation(current, location))
    clearLookup()
  }

  async function pickCover(file: File | undefined) {
    const current = ++pick.current
    setCoverFailure(null)
    // Cleared up front, failure included: the file input names the new file, so the old cover must not publish.
    edit({ cover: null })
    if (!file) {
      setReading(false)
      return
    }
    // Held so a mid-encode publish cannot leave the cover landing in the next, empty draft.
    setReading(true)
    const result = await readCover(file)
    if (current !== pick.current) return
    setReading(false)
    if (!result.ok) {
      setCoverFailure(result.reason)
      return
    }
    edit({ cover: result.cover })
  }

  async function publish() {
    if (!input || publishing || reading) return
    setPublishing(true)
    setFailure(null)
    let outcome: ComposeOutcome
    try {
      outcome = await createEvent(input)
    } catch (error) {
      console.error('publishing an event failed', error)
      setFailure('write')
      return
    } finally {
      setPublishing(false)
    }
    if (!outcome.ok) {
      setFailure(outcome.reason)
      return
    }
    setDraft(EMPTY_DRAFT)
    setTagDraft('')
    clearLookup()
    change(false)
    // Outside the try, after the draft is cleared: the record exists, so a failed navigation is logged, not reported
    // as a publish to retry.
    await router
      .navigate({
        to: '/events/$did/$rkey',
        params: { did: outcome.event.did, rkey: outcome.event.rkey },
      })
      .catch((error: unknown) => {
        console.error('navigating to the published event failed', error)
      })
  }

  // Clears the alerts and candidates, not the draft: a reopened modal keeps the viewer's words and pin.
  function change(next: boolean) {
    if (!next) {
      setCoverFailure(null)
      setFailure(null)
      clearLookup()
    }
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="max-w-lg" data-smash="menu">
        <DialogTitle>{t('compose.add')}</DialogTitle>
        <DialogDescription>
          {t('compose.body', { brand: BRAND_NAME })}
        </DialogDescription>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            void publish()
          }}
        >
          <div className={FIELD_CLASS}>
            <label className={LABEL_CLASS} htmlFor={`${field}-name`}>
              {t('compose.name')}
            </label>
            <Input
              id={`${field}-name`}
              value={draft.name}
              maxLength={EVENT_FIELD_MAX.name}
              required
              placeholder={t('compose.namePlaceholder')}
              onChange={(event) => edit({ name: event.target.value })}
            />
          </div>

          <div className={FIELD_CLASS}>
            <label className={LABEL_CLASS} htmlFor={`${field}-description`}>
              {t('compose.description')}
            </label>
            <Textarea
              id={`${field}-description`}
              rows={3}
              value={draft.description}
              maxLength={EVENT_FIELD_MAX.description}
              placeholder={t('compose.descriptionPlaceholder')}
              onChange={(event) => edit({ description: event.target.value })}
            />
          </div>

          <div className={FIELD_CLASS}>
            <label className={LABEL_CLASS} htmlFor={`${field}-location`}>
              {t('compose.location')}
            </label>
            <div className="flex gap-2">
              <Input
                id={`${field}-location`}
                className="min-w-0 flex-1"
                value={draft.location}
                maxLength={EVENT_FIELD_MAX.location}
                placeholder={t('compose.locationPlaceholder')}
                onChange={(event) => typeLocation(event.target.value)}
                onKeyDown={(event) => {
                  // Enter looks the address up rather than submitting; mid-IME Enter commits a reading.
                  if (event.nativeEvent.isComposing) return
                  if (event.key !== 'Enter') return
                  event.preventDefault()
                  void findPlace()
                }}
              />
              <Button
                type="button"
                variant="secondary"
                disabled={!draft.location.trim() || looking}
                onClick={() => void findPlace()}
              >
                {looking ? (
                  <LoaderCircleIcon className="animate-spin" aria-hidden />
                ) : (
                  <MapPinIcon aria-hidden />
                )}
                {t('compose.findPlace')}
              </Button>
            </div>
            {pinned ? (
              <p className="text-xs text-muted-foreground wrap-anywhere">
                {pinned}
              </p>
            ) : null}
            {lookup?.state === 'found' && lookup.places.length > 0 ? (
              // Labelled: it appears with no heading of its own.
              <ul
                aria-label={t('compose.placeOptions')}
                className="flex flex-col rounded-md border border-border p-1"
              >
                {lookup.places.map((place) => (
                  <li
                    key={`${place.latitude},${place.longitude},${place.label}`}
                  >
                    <button
                      type="button"
                      className="w-full rounded-sm px-2 py-1.5 text-left text-xs wrap-anywhere transition hover:bg-secondary"
                      onClick={() => choosePlace(place)}
                    >
                      {place.label}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {lookup?.state === 'found' && lookup.places.length === 0 ? (
              <p className="text-sm text-muted-foreground" role="status">
                {t('compose.placeNotFound')}
              </p>
            ) : null}
            {lookup?.state === 'failed' ? (
              <p className="text-sm text-destructive" role="alert">
                {t('compose.placeFailed')}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-4 sm:flex-row">
            <div className={`${FIELD_CLASS} min-w-0 flex-1`}>
              <label className={LABEL_CLASS} htmlFor={`${field}-starts`}>
                {t('compose.startsAt')}
              </label>
              {/* Zoneless; composeInput resolves it against the browser's zone. `min` is the index's horizon (earliestStart). */}
              <Input
                id={`${field}-starts`}
                type="datetime-local"
                min={earliestStart()}
                max={latestStart()}
                value={draft.startsAt}
                onChange={(event) => edit({ startsAt: event.target.value })}
              />
            </div>
            <div className={`${FIELD_CLASS} min-w-0 flex-1`}>
              <label className={LABEL_CLASS} htmlFor={`${field}-ends`}>
                {t('compose.endsAt')}
              </label>
              {/* Floored at the chosen start, or the horizon while there is none. */}
              <Input
                id={`${field}-ends`}
                type="datetime-local"
                min={draft.startsAt || earliestStart()}
                max={latestStart()}
                value={draft.endsAt}
                onChange={(event) => edit({ endsAt: event.target.value })}
              />
              {issue ? (
                <p className="text-sm text-destructive" role="alert">
                  {t(COMPOSE_ISSUE_KEYS[issue])}
                </p>
              ) : null}
            </div>
          </div>

          <div className={FIELD_CLASS}>
            <label className={LABEL_CLASS} htmlFor={`${field}-tags`}>
              {t('compose.tags')}
            </label>
            {draft.tags.length > 0 ? (
              <ul className="flex flex-wrap gap-1.5">
                {draft.tags.map((tag) => (
                  <li key={tag} className={CHIP_CLASS}>
                    {tag}
                    <button
                      type="button"
                      aria-label={t('compose.removeTag', { tag })}
                      className="rounded-full p-0.5 text-muted-foreground transition hover:text-foreground"
                      onClick={() => edit({ tags: removeTag(draft.tags, tag) })}
                    >
                      <X className="size-3" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {/* Enter commits a chip rather than the form. */}
            <Input
              id={`${field}-tags`}
              value={tagDraft}
              maxLength={EVENT_FIELD_MAX.tag}
              disabled={tagsAtCap(draft.tags)}
              placeholder={t('compose.tagsPlaceholder')}
              onChange={(event) => setTagDraft(event.target.value)}
              onBlur={commitTag}
              onKeyDown={(event) => {
                // Mid-IME these keys drive the candidate window; Enter would commit a half-composed reading.
                if (event.nativeEvent.isComposing) return
                if (event.key !== 'Enter' && event.key !== ',') return
                event.preventDefault()
                commitTag()
              }}
            />
          </div>

          <div className={FIELD_CLASS}>
            <label className={LABEL_CLASS} htmlFor={`${field}-cover`}>
              {t('compose.cover')}
            </label>
            <Input
              id={`${field}-cover`}
              type="file"
              accept="image/*"
              className="h-auto py-1.5"
              onChange={(event) => void pickCover(event.target.files?.[0])}
            />
            {preview ? (
              <img
                src={preview}
                alt=""
                className="mt-1 max-h-40 w-full rounded-md object-cover ring-1 ring-border"
              />
            ) : null}
            {coverFailure ? (
              <p className="text-sm text-destructive" role="alert">
                {t(COVER_FAILURE_KEYS[coverFailure])}
              </p>
            ) : null}
          </div>

          {failure ? (
            <p className="text-sm text-destructive" role="alert">
              {t(PUBLISH_FAILURE_KEYS[failure])}
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" onClick={() => change(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={!input || publishing || reading}>
              {publishing ? (
                <LoaderCircleIcon className="animate-spin" aria-hidden />
              ) : null}
              {publishing ? t('compose.publishing') : t('compose.publish')}
            </Button>
          </div>
        </form>
        <p className="text-xs text-muted-foreground">
          {/* Split at the link: clause order around it differs by language. */}
          {t('compose.aboutBefore', {
            brand: BRAND_NAME,
            company: COMPANY_NAME,
          })}{' '}
          <a
            href={COMPANY_URL}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4"
          >
            {t('compose.aboutLink', { company: COMPANY_NAME })}
          </a>{' '}
          {t('compose.aboutAfter')}.
        </p>
      </DialogContent>
    </Dialog>
  )
}

/**
 * The plus for whichever nav row is shown at this width; the dialog is ComposeProvider's. `className` is the row's,
 * so it wears what the links beside it wear.
 */
export function AddEventControl({
  className,
  children,
}: {
  className?: string
  children?: ReactNode
}) {
  const t = useTranslate()
  const openCompose = useOpenCompose()
  if (!openCompose) return null
  return (
    <button
      type="button"
      className={className}
      // Only where the glyph stands alone: an aria-label would override a visible label that is not contained in it in
      // every locale (WCAG 2.5.3).
      aria-label={children ? undefined : t('compose.add')}
      title={t('compose.add')}
      onClick={openCompose}
    >
      {/* Sized by the row's `[&_svg]` rule: header and bottom bar use different sizes. */}
      <Plus aria-hidden />
      {children}
    </button>
  )
}
