// First-run state lives client-side in localStorage: whether the viewer has
// been through (or dismissed) onboarding, and which interest tags they chose.
// It is deliberately not account state — onboarding exists precisely for
// viewers who have no account yet, and a signed-in viewer on a new device
// seeing the nudge once more is harmless.

import { readPref, writePref } from '#/lib/client-prefs'
import { cleanParam } from '#/lib/search'
import type { StorageLike } from '#/lib/client-prefs'

const ONBOARDED_KEY = 'atoll:onboarded'
const INTERESTS_KEY = 'atoll:interests'

export const MAX_INTERESTS = 8

// The one identity rule for an interest tag, shared with the welcome
// screen's chip dedup so "already selected" and "already saved" can never
// disagree.
export function tagKey(tag: string): string {
  return tag.trim().toLowerCase()
}

// `storage` is a test seam; omitted, the client-prefs default applies.
export function isOnboarded(storage?: StorageLike | null): boolean {
  return readPref(ONBOARDED_KEY, storage) === '1'
}

export function markOnboarded(storage?: StorageLike | null): void {
  writePref(ONBOARDED_KEY, '1', storage)
}

// Normalized through cleanParam (trimmed, empties and the pickers' "all"
// sentinel dropped — an interest the feed can't filter by is dead weight),
// deduped by tagKey (first spelling wins), capped. Applied on read as well
// as write so a hand-edited or stale payload can't balloon the chip row or
// hold a cap slot with a tag no chip renders.
function normalize(tags: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const tag of tags) {
    const value = cleanParam(tag)
    if (!value) continue
    const key = tagKey(value)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(value)
    if (out.length >= MAX_INTERESTS) break
  }
  return out
}

export function readInterests(storage?: StorageLike | null): string[] {
  const raw = readPref(INTERESTS_KEY, storage)
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    if (!parsed.every((t): t is string => typeof t === 'string')) return []
    return normalize(parsed)
  } catch {
    return []
  }
}

export function saveInterests(
  tags: string[],
  storage?: StorageLike | null,
): void {
  const normalized = normalize(tags)
  writePref(
    INTERESTS_KEY,
    normalized.length === 0 ? null : JSON.stringify(normalized),
    storage,
  )
}
