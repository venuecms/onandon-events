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

/** Strings as typed, so a half-written field is never re-rendered trimmed under the cursor. */
export type ComposeDraft = {
  name: string
  description: string
  location: string
  place: GeocodedPlace | null
  /** A zoneless wall clock, or '' when unset. */
  startsAt: string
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

/** Normalized like the request, so a tag that would collapse never appears twice; capped. */
export function addTag(tags: readonly string[], raw: string): string[] {
  const kept = normalizeEventTags(tags).slice(0, EVENT_TAGS_MAX)
  if (tagsAtCap(kept)) return kept
  return normalizeEventTags([...kept, raw]).slice(0, EVENT_TAGS_MAX)
}

export function removeTag(tags: readonly string[], tag: string): string[] {
  return tags.filter((entry) => entry !== tag)
}

/** Read in the viewer's zone: `datetime-local` has no offset, and only the device knows the zone. */
export function pickedInstant(value: string): string | undefined {
  if (!value) return undefined
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined
}

const DAY_MS = 24 * 60 * 60 * 1000

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function pickerValue(at: Date): string {
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(
    at.getHours(),
  )}:${pad(at.getMinutes())}`
}

// The server re-checks the horizon at submit time, so a floor exactly on it
// would refuse the date it had just offered.
const PICKER_SLACK_DAYS = 1

/** The index drops events older than its ingest horizon, so an earlier start would publish then vanish. */
export function earliestStart(now: Date = new Date()): string {
  const days = EVENT_MAX_AGE_DAYS_DEFAULT - PICKER_SLACK_DAYS
  return pickerValue(new Date(now.getTime() - days * DAY_MS))
}

// Catches a slipped year digit (`+020267-…`), which the contract refuses outright.
const PICKER_YEARS_AHEAD = 10

export function latestStart(now: Date = new Date()): string {
  const ceiling = new Date(now)
  ceiling.setFullYear(ceiling.getFullYear() + PICKER_YEARS_AHEAD)
  return pickerValue(ceiling)
}

/** Adopts the place's own name, when the provider gave one; a bare street address keeps the typed words. */
export function pickPlace(
  draft: ComposeDraft,
  place: GeocodedPlace,
): ComposeDraft {
  return { ...draft, place, location: place.name ?? draft.location }
}

/** Drops the resolved place, or one address's name could publish at another's coordinates. */
export function editLocation(
  draft: ComposeDraft,
  location: string,
): ComposeDraft {
  return { ...draft, location, place: null }
}

/** The end-time rules the contract also enforces, shown at the field. */
export type ComposeIssue = 'endWithoutStart' | 'endBeforeStart'

export function composeIssue(draft: ComposeDraft): ComposeIssue | null {
  if (!draft.endsAt) return null
  if (!draft.startsAt) return 'endWithoutStart'
  const [starts, ends] = [Date.parse(draft.startsAt), Date.parse(draft.endsAt)]
  if (!Number.isFinite(starts) || !Number.isFinite(ends)) return null
  return ends > starts ? null : 'endBeforeStart'
}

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

export function coverPreviewSrc(cover: EventCover): string {
  return `data:${cover.mimeType};base64,${cover.base64}`
}
