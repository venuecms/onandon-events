// First-run state lives client-side in localStorage: whether the viewer has
// been through (or dismissed) onboarding, which interest tags they chose,
// and which region they picked. It is deliberately not *only* account state
// — onboarding exists precisely for viewers who have no account yet; for
// signed-in viewers the same picks are additionally saved to the account
// (see lib/onboarding/prefs) so they survive a new device.

import { readPref, writePref } from '#/lib/client-prefs'
import { coordParam, usableCoords } from '#/lib/events/filter'
import { cleanParam } from '#/lib/search'
import type { StorageLike } from '#/lib/client-prefs'
import type { EventFilters } from '#/lib/events/types'

const ONBOARDED_KEY = 'atoll:onboarded'
const INTERESTS_KEY = 'atoll:interests'
const REGION_KEY = 'atoll:region'
const LOCATION_PROMPT_KEY = 'atoll:location-prompt'

export const MAX_INTERESTS = 8
// Longer than any real tag; a value past this is index noise or a forged
// payload, and it would otherwise be stored and rendered verbatim.
const MAX_INTEREST_LENGTH = 64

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

// Whether this device has been shown the location explainer (VEN-1063). Its
// own flag rather than the onboarded one: the explainer comes from the header
// control, which a viewer who never opens /welcome still sees, and answering
// one of the two must not answer the other. Like the onboarded flag it marks
// the device, so clearSavedPicks leaves it alone — and like every preference
// here, an unreachable storage degrades to "not yet seen", which costs at
// most one more ask per page.
export function locationPromptSeen(storage?: StorageLike | null): boolean {
  return readPref(LOCATION_PROMPT_KEY, storage) === '1'
}

export function markLocationPromptSeen(storage?: StorageLike | null): void {
  writePref(LOCATION_PROMPT_KEY, '1', storage)
}

// Normalized through cleanParam (trimmed, empties and the pickers' "all"
// sentinel dropped — an interest the feed can't filter by is dead weight),
// deduped by tagKey (first spelling wins), capped. Applied on read as well
// as write so a hand-edited or stale payload can't balloon the chip row or
// hold a cap slot with a tag no chip renders.
export function normalizeInterests(tags: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const tag of tags) {
    const value = cleanParam(tag)
    if (!value || value.length > MAX_INTEREST_LENGTH) continue
    const key = tagKey(value)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(value)
    if (out.length >= MAX_INTERESTS) break
  }
  return out
}

// The region the viewer picked during onboarding: the feed's geo params.
// Shared with the account-prefs payload, so parseRegion is the one gate both
// localStorage and the server fn input pass through.
export type SavedRegion = { lat: number; lng: number; city?: string }

export function parseRegion(value: unknown): SavedRegion | null {
  if (typeof value !== 'object' || value === null) return null
  const { lat, lng, city } = value as {
    lat?: unknown
    lng?: unknown
    city?: unknown
  }
  if (typeof lat !== 'number' || !Number.isFinite(lat)) return null
  if (typeof lng !== 'number' || !Number.isFinite(lng)) return null
  if (!usableCoords(lat, lng)) return null
  // coordParam keeps every copy of a region byte-identical to the form every
  // other store holds, so a region read back from storage compares equal to
  // the one that was picked.
  const region: SavedRegion = { lat: coordParam(lat), lng: coordParam(lng) }
  if (typeof city === 'string') {
    const cleaned = cleanParam(city)
    if (cleaned) region.city = cleaned
  }
  return region
}

export function readRegion(storage?: StorageLike | null): SavedRegion | null {
  const raw = readPref(REGION_KEY, storage)
  if (!raw) return null
  try {
    return parseRegion(JSON.parse(raw))
  } catch {
    return null
  }
}

export function saveRegion(
  region: SavedRegion | null,
  storage?: StorageLike | null,
): void {
  const parsed = region === null ? null : parseRegion(region)
  writePref(
    REGION_KEY,
    parsed === null ? null : JSON.stringify(parsed),
    storage,
  )
}

// The one shape gate for an interests payload, shared between localStorage
// and the account-prefs server fn so the two stores can't drift on what a
// valid list is. null means "not an interests list at all"; the caller
// decides whether that degrades (readInterests) or rejects (prefs input).
export function parseInterests(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  if (!value.every((t): t is string => typeof t === 'string')) return null
  return normalizeInterests(value)
}

export function readInterests(storage?: StorageLike | null): string[] {
  const raw = readPref(INTERESTS_KEY, storage)
  if (!raw) return []
  try {
    return parseInterests(JSON.parse(raw)) ?? []
  } catch {
    return []
  }
}

export function saveInterests(
  tags: string[],
  storage?: StorageLike | null,
): void {
  const normalized = normalizeInterests(tags)
  writePref(
    INTERESTS_KEY,
    normalized.length === 0 ? null : JSON.stringify(normalized),
    storage,
  )
}

// Picks → All Events search params, for finish() and a signed-out viewer.
//
// The region is not among them any more (VEN-1085): onboarding writes it to
// the location store on its way out (see the welcome screen's save effect),
// and the feed it lands on reads the store. Putting it here as well would
// have been the coordinates in a URL — the one place they must not be — and
// the restore it leaned on is gone.
export function picksSearch(tag?: string): EventFilters {
  return tag === undefined ? {} : { tag: [tag] }
}

// The region/interests pair as both stores hold it: localStorage on this
// device, and DiscoveryPrefs on the account. Structural on purpose — prefs.ts
// reaches the auth KV, and nothing in the client gate needs to import it.
export type SavedPicks = {
  region: SavedRegion | null
  interests: readonly string[]
}

// What the welcome gate is asked about. The device half is always known (the
// three localStorage reads above); the account half is the viewer's own
// payload, and is ignored signed out, where there is no account to read.
export type WelcomeGate = SavedPicks & {
  signedIn: boolean
  // This device has been through onboarding, or dismissed it.
  onboarded: boolean
  // The repos the viewer follows, and the account's copy of the picks.
  followedDids?: readonly string[]
  accountPicks?: SavedPicks | null
}

// Whether the landing page owes this viewer the setup screen rather than a
// feed (VEN-1064). The nudge on `/` was the only route into onboarding, and a
// visitor with nothing set up got a feed of whatever the index happened to
// hold, with the offer to fix that as a dismissible card above it.
//
// The onboarded flag short-circuits everything, and has to: finishing the
// setup screen with no picks at all is allowed ("Show me events" over a blank
// form), and dismissing the nudge is an answer rather than a snooze — so
// without it a viewer who declined would be sent back here on every visit,
// with the Back button landing them on the gate again. It is device state, so
// the cost is one dismissal per browser.
//
// Signed out, the picks on the device are the whole question: there is nothing
// else that could make the feed theirs.
//
// Signed in, both of the things For You is composed from count, and either one
// missing is enough — a viewer following nobody has an empty feed whatever
// region they picked, and a viewer with no region gets one that is not about
// anywhere. The account's copy of the picks answers alongside the device's, so
// a viewer who set up on another browser is not sent back through it here.
export function needsWelcome(gate: WelcomeGate): boolean {
  if (gate.onboarded) return false
  const onDevice = hasPicks(gate)
  if (!gate.signedIn) return !onDevice
  const picked = onDevice || hasPicks(gate.accountPicks)
  return !picked || (gate.followedDids?.length ?? 0) === 0
}

function hasPicks(picks: SavedPicks | null | undefined): boolean {
  if (!picks) return false
  return picks.region !== null || picks.interests.length > 0
}

// Where the landing page belongs for this viewer, or null to stay on it.
//
// needsWelcome answers one half of that and used to be the whole of it, which
// left a third case with nowhere to go (VEN-1087): a signed-out viewer who has
// been through onboarding. For You is a feed composed out of an account's
// follows and saves, so without one there is nothing to compose it from — what
// that page is for them is the sign-in hero, with the first-run nudge above it
// offering something they have already answered. The listing is the page that
// can be about them: every event there is, around the location they picked,
// which the location store carries (VEN-1085 took it out of the URL, so there
// is nothing to pass here) and which the listing's own controls can change.
//
// Be straight about what the hop costs, because the hero is not a blank page.
// SignedOutLanding puts three public columns under it — the index's first
// page, the activity feed, and the discovery rail — and the listing replaces
// all three with one of them, filterable. That is the trade this rule makes:
// a page that cannot be personalised, carrying some of everything, for the one
// page that answers "what is on near me" properly. The rail is the real loss,
// and /welcome is still where its starter packs live.
//
// Signed in there is no second case: For You is theirs, set up or not.
//
// The two rules are ordered, not combined. Onboarded short-circuits
// needsWelcome, so this reads as "setup if it is still owed, the listing if it
// is settled and there is no feed behind it" — and a viewer who has picks but
// never finished or dismissed the setup screen stays on the hero, where the
// nudge is still the only route into it.
//
// Which makes every way the flag gets set a way into this rule, dismissing the
// nudge included — and that is the intended reading, not an oversight. The
// flag has meant "this device has answered the offer" since VEN-1064 (a blank
// "Show me events" sets it, so picks cannot stand in for it), and a viewer who
// closed the card has answered it. The cost is that the hero stops being the
// signed-out landing page on that device: its pitch is gone, though the Sign
// in it offers rides every page in the header. The gain is that the viewers
// who said "not now" to setting up are the ones most likely to want a list of
// events, which is what the hero was standing in front of.
//
// Dismissing does not take effect until their next arrival, though — the gate
// is an effect over the payload behind it, not a subscription to localStorage,
// so the write does not re-run it. Deliberate: a viewer who has just closed a
// card is the worst moment to move the page out from under them.
//
// Not the viewer's picks instead of the flag, which is the obvious-looking
// alternative: finishing the setup screen with a blank form is allowed, so
// picks would strand exactly the viewer who went through onboarding and chose
// nothing on the page this rule exists to take them off.
//
// The flag outliving a sign-out is the same reading from the other end
// (clearSavedPicks empties the picks and keeps it, because it marks the device
// and not the account): signing out on `/` now lands on the listing rather
// than on the hero. Which is the right page for who they now are — the
// header's Sign in is the confirmation that they left, and it is on every one
// of them.
export type LandingRedirect = '/welcome' | '/events'

export function landingRedirect(gate: WelcomeGate): LandingRedirect | null {
  if (needsWelcome(gate)) return '/welcome'
  if (!gate.signedIn && gate.onboarded) return '/events'
  return null
}

// Sign-out hygiene: the picks were just persisted to (or made on behalf of)
// the account that is leaving, and a shared browser's next viewer must not
// inherit them — or worse, upload them to their own account from /welcome.
// The onboarded flag stays: it marks the device, not the account.
export function clearSavedPicks(storage?: StorageLike | null): void {
  writePref(INTERESTS_KEY, null, storage)
  writePref(REGION_KEY, null, storage)
}
