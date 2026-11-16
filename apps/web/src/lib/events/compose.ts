import { EVENT_TAGS_MAX, normalizeEventTags } from '@atoll/contracts/primitives'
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
