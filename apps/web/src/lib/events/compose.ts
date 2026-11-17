import {
  EVENT_MAX_AGE_DAYS_DEFAULT,
  EVENT_TAGS_MAX,
  normalizeEventTags,
} from '@atoll/contracts/primitives'
import type { CreateEventInput, EventCover } from '@atoll/contracts'

/**
 * What the compose dialog holds while it is open: strings as typed, so a
 * half-written field is never re-rendered as its trimmed form under the
 * cursor. `composeInput` is the one place this becomes the request.
 */
export type ComposeDraft = {
  name: string
  description: string
  location: string
  /** The picker's value — a zoneless wall clock, or '' when unset. */
  startsAt: string
  tags: string[]
  cover: EventCover | null
}

export const EMPTY_DRAFT: ComposeDraft = {
  name: '',
  description: '',
  location: '',
  startsAt: '',
  tags: [],
  cover: null,
}

export function tagsAtCap(tags: readonly string[]): boolean {
  return tags.length >= EVENT_TAGS_MAX
}

/**
 * The chips after the viewer commits what they typed. Normalized by the same
 * rule the request is, so a tag that would collapse into an existing one never
 * appears as a second chip — and nothing is added past the cap.
 */
export function addTag(tags: readonly string[], raw: string): string[] {
  const kept = normalizeEventTags(tags).slice(0, EVENT_TAGS_MAX)
  if (tagsAtCap(kept)) return kept
  return normalizeEventTags([...kept, raw]).slice(0, EVENT_TAGS_MAX)
}

export function removeTag(tags: readonly string[], tag: string): string[] {
  return tags.filter((entry) => entry !== tag)
}

/**
 * The instant a zoneless picker value names, read in the viewer's own zone —
 * which is the zone they picked it in. `datetime-local` has no offset of its
 * own, and the record carries an instant, so the conversion has to happen on
 * the device that knows the zone rather than on a server that does not.
 */
export function startsAtInstant(value: string): string | undefined {
  if (!value) return undefined
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined
}

const DAY_MS = 24 * 60 * 60 * 1000

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** A moment as the zoneless local wall clock a datetime-local input holds. */
function pickerValue(at: Date): string {
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(
    at.getHours(),
  )}:${pad(at.getMinutes())}`
}

// How far inside the horizon the picker's floor sits. The server re-checks the
// same horizon when the form is submitted, against the clock at that moment —
// so a floor exactly on it would refuse the earliest date it had just offered,
// to anyone who spent a minute on the rest of the form.
const PICKER_SLACK_DAYS = 1

/**
 * The earliest start the picker will accept, as the zoneless value the input
 * compares `min` against.
 *
 * The index drops anything older than its ingest horizon, on the way in and
 * again on every read, so an event dated before it is published and then
 * absent from its own page — which a mistyped year is enough to cause. The
 * server refuses that too (core's createEvent), against the configured horizon
 * rather than this default; the browser is only where the refusal is useful.
 */
export function earliestStart(now: Date = new Date()): string {
  const days = EVENT_MAX_AGE_DAYS_DEFAULT - PICKER_SLACK_DAYS
  return pickerValue(new Date(now.getTime() - days * DAY_MS))
}

// How far ahead the picker will go. A date picker's year field takes as many
// digits as are typed, and a slipped one gives `+020267-…`, which the contract
// refuses as no date at all — so the ceiling is here, where the viewer can see
// what it refused. Far enough out that no real listing meets it.
const PICKER_YEARS_AHEAD = 10

/** The latest start the picker will accept, in the same form as the floor. */
export function latestStart(now: Date = new Date()): string {
  const ceiling = new Date(now)
  ceiling.setFullYear(ceiling.getFullYear() + PICKER_YEARS_AHEAD)
  return pickerValue(ceiling)
}

/** The request this draft is, or null while it is not one yet. */
export function composeInput(draft: ComposeDraft): CreateEventInput | null {
  const name = draft.name.trim()
  if (!name) return null
  return {
    name,
    description: draft.description.trim() || undefined,
    location: draft.location.trim() || undefined,
    startsAt: startsAtInstant(draft.startsAt),
    tags: normalizeEventTags(draft.tags),
    image: draft.cover ?? undefined,
  }
}

/** What an `<img src>` shows a picked cover from, before it is published. */
export function coverPreviewSrc(cover: EventCover): string {
  return `data:${cover.mimeType};base64,${cover.base64}`
}
