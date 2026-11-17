import { useId, useMemo, useRef, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { LoaderCircleIcon, Plus, X } from 'lucide-react'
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
  coverPreviewSrc,
  earliestStart,
  latestStart,
  EMPTY_DRAFT,
  removeTag,
  tagsAtCap,
} from '#/lib/events/compose'
import { readCover } from '#/lib/events/cover'
import { createEvent } from '#/lib/events/functions'
import { useTranslate } from '#/lib/i18n/context'
import { EVENT_FIELD_MAX } from '@atoll/contracts/primitives'
import type { ComposeOutcome } from '#/lib/events/functions'
import type { ComposeDraft } from '#/lib/events/compose'
import type { CoverFailure } from '#/lib/events/cover'
import type { PlainMessageKey } from '#/lib/i18n/messages'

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
  // Which pick the preview belongs to. Re-encoding is slow enough to pick
  // twice during one of them, and the two finish in whichever order the files
  // decode — so without this the slower, earlier file can land as the cover.
  const pick = useRef(0)
  // Null until there is a title, which is what the submit button reads: the
  // form and the server agree on what a composable draft is because this is
  // the same function that builds the request.
  const input = composeInput(draft)
  // The data URL is the whole encoded cover — up to a megabyte of string —
  // and rebuilding it on every keystroke would hand React a fresh one to
  // compare each time.
  const preview = useMemo(
    () => (draft.cover ? coverPreviewSrc(draft.cover) : null),
    [draft.cover],
  )

  function edit(patch: Partial<ComposeDraft>) {
    setDraft((current) => ({ ...current, ...patch }))
  }

  function commitTag() {
    if (!tagDraft.trim()) return
    edit({ tags: addTag(draft.tags, tagDraft) })
    setTagDraft('')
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
  // file or a write from the last time it was open.
  function change(next: boolean) {
    if (!next) {
      setCoverFailure(null)
      setFailure(null)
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

          <div className="flex flex-col gap-4 sm:flex-row">
            <div className={`${FIELD_CLASS} min-w-0 flex-1`}>
              <label className={LABEL_CLASS} htmlFor={`${field}-location`}>
                {t('compose.location')}
              </label>
              <Input
                id={`${field}-location`}
                value={draft.location}
                maxLength={EVENT_FIELD_MAX.location}
                placeholder={t('compose.locationPlaceholder')}
                onChange={(event) => edit({ location: event.target.value })}
              />
            </div>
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

/** The header's plus, and the dialog it opens. */
export function AddEventControl() {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        variant="secondary"
        size="icon-sm"
        aria-label={t('compose.add')}
        title={t('compose.add')}
        onClick={() => setOpen(true)}
      >
        <Plus aria-hidden />
      </Button>
      <AddEventDialog open={open} onOpenChange={setOpen} />
    </>
  )
}
