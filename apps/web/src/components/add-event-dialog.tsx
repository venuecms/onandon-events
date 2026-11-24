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
import { BRAND_NAME } from '#/lib/brand'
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
import { createEvent, lookupPlaces } from '#/lib/events/functions'
import { useOpenCompose } from '#/components/compose-provider'
import { useTranslate } from '#/lib/i18n/context'
import { EVENT_FIELD_MAX } from '@onandon/events-contracts/primitives'
import type { ComposeOutcome, PlaceLookup } from '#/lib/events/functions'
import type { ComposeDraft, ComposeIssue } from '#/lib/events/compose'
import type { CoverFailure } from '#/lib/events/cover'
import type { GeocodedPlace } from '@onandon/events-contracts'
import type { PlainMessageKey } from '#/lib/i18n/messages'
import type { ReactNode } from 'react'

const FIELD_CLASS = 'flex flex-col gap-1.5'
const LABEL_CLASS = 'text-sm font-medium'
// The chip holds a tag the viewer typed, so it has to be able to break one —
// the hazard layout-overflow.test.ts exists for.
const CHIP_CLASS =
  'inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-secondary py-0.5 pr-1 pl-2.5 text-xs wrap-anywhere'

const COVER_FAILURE_KEYS = {
  unreadable: 'compose.imageUnreadable',
  tooLarge: 'compose.imageTooLarge',
} as const satisfies Record<CoverFailure, PlainMessageKey>

// Why the publish did not happen. `write` is everything that threw, which is
// the retryable half; `unlistable` is the one refusal that comes back as a
// value, because retrying it unchanged can only fail again.
type PublishFailure = 'write' | Extract<ComposeOutcome, { ok: false }>['reason']

const PUBLISH_FAILURE_KEYS = {
  write: 'compose.failed',
  unlistable: 'compose.tooOld',
} as const satisfies Record<PublishFailure, PlainMessageKey>

const COMPOSE_ISSUE_KEYS = {
  endWithoutStart: 'compose.endWithoutStart',
  endBeforeStart: 'compose.endBeforeStart',
} as const satisfies Record<ComposeIssue, PlainMessageKey>

// What a lookup came back with. `null` is "nothing to show" — before the
// button is first pressed, and again whenever the question is reopened or the
// answer is taken: typing a new line, picking a place, closing the modal.
//
// Deliberately not where "a request is in flight" lives. That is its own
// boolean, because this one is cleared by all of the above while the request
// those clears superseded is still open, and the two facts drive different
// things: this draws the list, that holds the button.
type Lookup =
  null | { state: 'failed' } | { state: 'found'; places: GeocodedPlace[] }

/**
 * Compose an event into the viewer's own repo (VEN-1143) — the basics only:
 * what it is called, what it is, where and when, a cover and some tags.
 *
 * Controlled, because the trigger lives in the header beside the account menu
 * while the modal is a portal, and because every way out of it (Escape, the
 * overlay, Cancel) has to be the same answer.
 */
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
  // Which pick the preview belongs to. Re-encoding is slow enough to pick
  // twice during one of them, and the two finish in whichever order the files
  // decode — so without this the slower, earlier file can land as the cover.
  const pick = useRef(0)
  // The same race, for the address: a lookup can still be in flight when the
  // viewer presses again or retypes the line, and an answer that arrives after
  // either is about a query that is no longer in the field.
  const ask = useRef(0)
  // Null until there is a title, which is what the submit button reads: the
  // form and the server agree on what a composable draft is because this is
  // the same function that builds the request.
  const input = composeInput(draft)
  // Said beside the end field rather than on the submit button, which is only
  // disabled: the reason a draft is not publishable has to be where the field
  // it is about is.
  const issue = composeIssue(draft)
  // The data URL is the whole encoded cover — up to a megabyte of string —
  // and rebuilding it on every keystroke would hand React a fresh one to
  // compare each time.
  const preview = useMemo(
    () => (draft.cover ? coverPreviewSrc(draft.cover) : null),
    [draft.cover],
  )
  // The pin under the location line: the address the geocoder resolved and the
  // coordinate it gave, which together are how a viewer checks that the place
  // it found is the place they meant. Hoisted to a name because the provider's
  // own text rides inside it, and layout-overflow.test.ts names the node.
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
   * One request per press of the button — never one per keystroke, which is
   * what Nominatim's usage policy forbids outright.
   *
   * And never two at once: `looking` is held until the request settles, not
   * until its answer is wanted, so retyping mid-flight re-enables nothing. It
   * guarded on the candidate list before, which every retype cleared — so a
   * viewer correcting an address pressed Find again and put a second live
   * request up, with only the answers discarded. The policy is about requests.
   */
  async function findPlace() {
    const query = draft.location.trim()
    if (!query || looking) return
    const current = ++ask.current
    setLooking(true)
    setLookup(null)
    const outcome = await lookupPlaces({ data: { query } }).catch(
      (error: unknown): PlaceLookup => {
        console.error('looking up an address failed', error)
        return { ok: false, reason: 'unavailable' }
      },
    )
    // Unconditional: this request has settled whoever is still waiting on it.
    setLooking(false)
    // But its answer is about a line, a draft or a modal that has since become
    // something else — see clearLookup.
    if (current !== ask.current) return
    if (!outcome.ok) {
      // The pin stays. A provider that could not be reached has said nothing
      // about the place the viewer already confirmed, and taking the
      // coordinate away over an outage of ours is the one outcome they cannot
      // undo without a second lookup that is also failing.
      setLookup({ state: 'failed' })
      return
    }
    // An answer, so the previous one is superseded — including the pin taken
    // from it, which would otherwise read "Pinned to …" over "No address
    // found." and publish coordinates nothing on screen still claims.
    edit({ place: null })
    setLookup({ state: 'found', places: outcome.places })
  }

  // Every end of a lookup goes through here, and all of them bump `ask`: one
  // still in flight is about a line, a draft or a modal that is about to be
  // something else, and an answer arriving after any of them would repaint
  // candidates into it.
  function clearLookup() {
    ask.current += 1
    setLookup(null)
  }

  // The pin the viewer chose, and the end of the lookup: the candidate list has
  // served its purpose, and leaving it up invites a second pick over the first.
  function choosePlace(place: GeocodedPlace) {
    setDraft((current) => pickPlace(current, place))
    clearLookup()
  }

  // Typing in the location line drops the pin it resolved (see editLocation),
  // which also makes any candidate list on screen an answer to words that are
  // no longer there.
  function typeLocation(location: string) {
    setDraft((current) => editLocation(current, location))
    clearLookup()
  }

  async function pickCover(file: File | undefined) {
    const current = ++pick.current
    setCoverFailure(null)
    // Cleared up front, including on a failure below: the file input now names
    // the file that was just picked, and leaving the previous cover in the
    // draft would publish an image the preview beside it no longer shows.
    edit({ cover: null })
    if (!file) {
      setReading(false)
      return
    }
    // Publishing is held while this runs: submitting mid-encode would publish
    // the event without the cover, and the cover would then land in the empty
    // draft the publish left behind — the next compose would open holding the
    // last one's poster.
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
      outcome = await createEvent({ data: input })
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
    // Outside the try, and after the draft is cleared: the record exists from
    // here on, so a failed navigation must not report a publish that happened
    // as one to try again. It is logged rather than raised for the same
    // reason — the viewer is on the page they were on, with the event
    // published, and nothing here can say that better than the URL can.
    await router
      .navigate({
        to: '/events/$did/$rkey',
        params: { did: outcome.event.did, rkey: outcome.event.rkey },
      })
      .catch((error: unknown) => {
        console.error('navigating to the published event failed', error)
      })
  }

  // Only the alerts, not the draft: a viewer who closes the modal mid-sentence
  // and opens it again should find their words, but not the red line about a
  // file or a write from the last time it was open. The candidate list goes
  // with them — the pin it produced is part of the draft and stays.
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
                  // Enter looks the address up rather than submitting the
                  // form, the same reason the tag field takes it: the submit is
                  // the one button at the bottom. Guarded on composition like
                  // that field — mid-IME Enter commits a reading.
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
              // Labelled because it appears with no heading of its own: a
              // screen reader lands in a list of addresses with nothing saying
              // what the list is for.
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
              {/* Zoneless by construction; composeInput resolves it against
                  the browser's zone, which is the one it was picked in. `min`
                  is the index's horizon — see earliestStart. */}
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
              {/* Floored at the start the viewer picked, so the commonest
                  mistake is refused by the picker itself. The floor is the
                  horizon again while there is no start — composeIssue is what
                  refuses an end without one. */}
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
            {/* Enter commits a chip rather than the form — the submit is the
                one button at the bottom, and a half-typed tag is not a
                publish. */}
            <Input
              id={`${field}-tags`}
              value={tagDraft}
              maxLength={EVENT_FIELD_MAX.tag}
              disabled={tagsAtCap(draft.tags)}
              placeholder={t('compose.tagsPlaceholder')}
              onChange={(event) => setTagDraft(event.target.value)}
              onBlur={commitTag}
              onKeyDown={(event) => {
                // Mid-IME-composition these keys drive the candidate window,
                // and hijacking Enter there would commit the half-composed
                // reading as a chip — the guard onHandleKeyDown makes on the
                // login field.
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
            {/* Through `change`, like Escape and the overlay: Cancel is the
                visible way out of this modal, and all three owe the same
                cleanup. */}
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
      </DialogContent>
    </Dialog>
  )
}

/**
 * The plus, in whichever nav row is the one at this width.
 *
 * The dialog it opens is not here: both rows render one of these and the dialog
 * is one for the app, so that a draft survives the breakpoint the rows swap at
 * (see ComposeProvider).
 *
 * `className` is the row's, not this component's: the plus sits among the nav
 * items, and in each row it wears what the links beside it wear. No button
 * chrome of its own — it is a glyph with an accessible name, which is the whole
 * of what it looks like.
 */
export function AddEventControl({
  className,
  children,
}: {
  className?: string
  /**
   * A label under the glyph, for the row whose other items have one — supplied
   * by that row, which owns how its labels are set and bounded.
   */
  children?: ReactNode
}) {
  const t = useTranslate()
  const openCompose = useOpenCompose()
  // No provider, no dialog to open: a plus that did nothing would be worse
  // than none. Only reachable from a tree mounted without the app shell.
  if (!openCompose) return null
  return (
    <button
      type="button"
      className={className}
      // Only where the glyph stands alone. With a visible label the label is
      // the name: an aria-label would override it with a sentence that does
      // not contain it in every locale ("Ny" against "Lägg till ett
      // evenemang"), which is what WCAG 2.5.3 is about — someone speaking
      // the words they can see has to hit the control they can see. The
      // title carries the longer sentence either way.
      aria-label={children ? undefined : t('compose.add')}
      title={t('compose.add')}
      onClick={openCompose}
    >
      {/* Sized by the row too, through its `[&_svg]` rule: the glyph has to
          match the labels beside it in the header and the icons beside it in
          the bottom bar, and those are two different sizes. */}
      <Plus aria-hidden />
      {children}
    </button>
  )
}
