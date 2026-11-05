import type { ActivityActor, ActivityLine } from './types'

// How many people a phrase spells out before the rest become a count. Three
// fits the activity column — 340px on a desktop, a phone's width on the
// Activity tab — and past it the names stop being information: a card
// headed by six of them buries the event it is about.
//
// Exported because it is also what a card needs identities for:
// CARD_NAME_SLOTS is derived from it, so raising one raises the other and a
// page never resolves a profile whose name can't be printed.
export const MAX_NAMES = 3

// An actor's name for prose: display name first, then @handle. Null rather
// than a fallback string, because a card can hold several actors and
// "Someone, Someone and Someone" is not a sentence — the list builder below
// turns unnamed actors into a count instead.
function actorName(actor: ActivityActor): string | null {
  const profile = actor.profile
  if (profile?.displayName) return profile.displayName
  if (profile?.handle) return `@${profile.handle}`
  return null
}

// The face at the head of a card, which holds one however many people it
// names: the first person the phrase names, so the avatar and the sentence
// beside it lead with the same person. `initial` is what shows while the image
// loads, if it fails, or if that person has no avatar; it is empty when the
// card names nobody.
export function cardAvatar(lines: readonly ActivityLine[]): {
  url?: string
  initial: string
} {
  for (const line of lines) {
    for (const actor of line.actors) {
      const name = actorName(actor)
      if (name === null) continue
      const initial = Array.from(name.replace(/^@/, ''))[0] ?? ''
      return { url: actor.profile?.avatar, initial: initial.toUpperCase() }
    }
  }
  return { initial: '' }
}

// The people on a card as a noun phrase: "Alice", "Alice and Bob",
// "Alice, Bob and Cara", "Alice, Bob, Cara and 2 others".
//
// Name slots go to the actors this page could resolve, scanning the whole
// card rather than stopping at the first MAX_NAMES entries: an unresolved
// DID has no name to print, so letting it hold a slot would spend the
// headline on "2 others" while someone with a real name sat below the cut.
// The cost is that the names need not be the card's newest actors, which is
// the right trade — a name identifies a person, a position doesn't.
//
// `total` and not `actors.length`, because the two differ by design: a card
// carries identities for at most CARD_NAME_SLOTS of its people and a count of
// all of them, so reading the array would turn "and 397 others" into "and 1
// other" — the page understating what it knows.
function actorList(actors: readonly ActivityActor[], total: number): string {
  const names: string[] = []
  for (const actor of actors) {
    if (names.length === MAX_NAMES) break
    const name = actorName(actor)
    if (name !== null) names.push(name)
  }
  // Everyone the names don't cover: the people past MAX_NAMES, the ones the
  // page never resolved an identity for, and the DIDs the appview couldn't
  // resolve — counted together because the phrase can say nothing more
  // specific about any of them.
  const extra = total - names.length
  if (names.length === 0) {
    // No name at all to lead with. "1 person" would be a worse "Someone",
    // and a card with no actors is unreachable through joinActivity — but
    // it must not render arithmetic on the way there.
    return extra <= 1 ? 'Someone' : `${extra} people`
  }
  if (extra > 0) {
    return `${names.join(', ')} and ${extra} ${extra === 1 ? 'other' : 'others'}`
  }
  if (names.length === 1) return names[0]
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

// Frame 31 activity phrases: "<who> is going to:" over a quoted event card
// (the card carries the event's name, venue and date). Since VEN-1017 one
// card can hold several people — every RSVP for an event groups into one —
// so the verb agrees with how many there are, counting the line's people
// rather than the rendered phrase: "and 1 other" is a plural subject.
// Only the line that actually sits against the quoted event card carries the
// colon pointing at it: a card with both a going and an interested line used
// to stack two, and the first pointed at the second sentence rather than at
// the event.
//
// An earlier line also drops its preposition and takes a comma, because
// keeping it is a garden path — "Alice is going to, Bob is interested in:"
// parses on first read as Alice going to *Bob*. Without it the two lines are
// one clean coordinated phrase about one event: "Alice is going," / "Bob is
// interested in:". `last` defaults true because a card usually has one line.
export function activityPhrase(line: ActivityLine, last = true): string {
  const total = Math.max(line.total, line.actors.length)
  const who = actorList(line.actors, total)
  const be = total > 1 ? 'are' : 'is'
  switch (line.kind) {
    case 'going':
      return last ? `${who} ${be} going to:` : `${who} ${be} going,`
    case 'interested':
      return last ? `${who} ${be} interested in:` : `${who} ${be} interested,`
    case 'posted':
      return last ? `${who} posted about:` : `${who} posted,`
  }
}
