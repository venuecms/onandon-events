import {
  EVENT_MAX_AGE_DAYS_DEFAULT,
  EVENT_TAGS_MAX,
  normalizeEventTags,
} from '@onandon/events-contracts/primitives'
import type {
  CreateEventInput,
  EventCover,
  GeocodedPlace,
} from '@onandon/events-contracts'

/**
 * What the compose dialog holds while it is open: strings as typed, so a
 * half-written field is never re-rendered as its trimmed form under the
 * cursor. `composeInput` is the one place this becomes the request.
 */
export type ComposeDraft = {
  name: string
  description: string
  location: string
  /** The place the location line resolved to, or null while it is only text. */
  place: GeocodedPlace | null
  /** The picker's value — a zoneless wall clock, or '' when unset. */
  startsAt: string
  /** The same, for the end of the event. */
  endsAt: string
  tags: string[]
  cover: EventCover | null
}

export const EMPTY_DRAFT: ComposeDraft = {
  name: '',
  description: '',
  location: '',
  place: null,
  startsAt: '',
  endsAt: '',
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
export function pickedInstant(value: string): string | undefined {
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
//
// The floor is the horizon (earliestStart) and stays there even for a draft
// with an end time, which `createEvent` would accept a pre-horizon start for.
// The feed buckets and sorts on `starts_at` alone, so such an event lists as a
// past one however long it runs — a start the horizon refuses is worth almost
// nothing here and a slipped year digit costs the compose entirely. `POST
// /v1/events` is where a client with a real reason writes one.
const PICKER_YEARS_AHEAD = 10

/** The latest start the picker will accept, in the same form as the floor. */
export function latestStart(now: Date = new Date()): string {
  const ceiling = new Date(now)
  ceiling.setFullYear(ceiling.getFullYear() + PICKER_YEARS_AHEAD)
  return pickerValue(ceiling)
}

/**
 * The draft with a looked-up place adopted.
 *
 * The line becomes the place's own name, which is what a viewer who typed
 * "fylkingen stockholm" meant by it. Only when the provider gave one though: a
 * plain street address has no venue name, and the whole formatted line is both
 * too long to sit in the field and wrong as the record's name for the place —
 * the address fields carry that. There the words the viewer typed stay, which
 * is the best name anyone here has for it.
 */
export function pickPlace(
  draft: ComposeDraft,
  place: GeocodedPlace,
): ComposeDraft {
  return { ...draft, place, location: place.name ?? draft.location }
}

/**
 * The draft after the location line is edited by hand.
 *
 * A resolved place does not survive it: the coordinate was an answer to the
 * words that were there, and keeping it would let a viewer resolve one address,
 * retype a different one over it, and publish the second name at the first
 * one's coordinates. An incomplete record beats a wrong one, and the pin
 * visibly goes with the line it belonged to.
 */
export function editLocation(
  draft: ComposeDraft,
  location: string,
): ComposeDraft {
  return { ...draft, location, place: null }
}

/**
 * Why this draft is not publishable yet, beyond a missing title.
 *
 * Both are about the end time, and both are refused by the contract too — this
 * is the same rule where the viewer can see which field it is about. A start
 * that does not parse is not reported here: that is the picker's own `min` and
 * `max`, and the server re-checks the horizon regardless.
 */
export type ComposeIssue = 'endWithoutStart' | 'endBeforeStart'

export function composeIssue(draft: ComposeDraft): ComposeIssue | null {
  if (!draft.endsAt) return null
  if (!draft.startsAt) return 'endWithoutStart'
  const [starts, ends] = [Date.parse(draft.startsAt), Date.parse(draft.endsAt)]
  if (!Number.isFinite(starts) || !Number.isFinite(ends)) return null
  return ends > starts ? null : 'endBeforeStart'
}

/** The request this draft is, or null while it is not one yet. */
export function composeInput(draft: ComposeDraft): CreateEventInput | null {
  const name = draft.name.trim()
  if (!name) return null
  if (composeIssue(draft)) return null
  return {
    name,
    description: draft.description.trim() || undefined,
    location: draft.location.trim() || undefined,
    place: draft.place ?? undefined,
    startsAt: pickedInstant(draft.startsAt),
    endsAt: pickedInstant(draft.endsAt),
    tags: normalizeEventTags(draft.tags),
    image: draft.cover ?? undefined,
  }
}

/** What an `<img src>` shows a picked cover from, before it is published. */
export function coverPreviewSrc(cover: EventCover): string {
  return `data:${cover.mimeType};base64,${cover.base64}`
}
