import type { Translator } from '#/lib/i18n/translate'
import type { ActivityActor, ActivityLine } from './types'

// How many faces a card's pile shows before the rest become an ellipsis circle.
//
// Exported because it is also what a card needs identities for:
// CARD_NAME_SLOTS is derived from it, so raising one raises the other and a
// page never resolves a profile it can't show.
export const MAX_NAMES = 4

// An actor's name for prose: display name first, then @handle. Null rather
// than a fallback string, so callers decide what an unnamed actor becomes.
function actorName(actor: ActivityActor): string | null {
  const profile = actor.profile
  if (profile?.displayName) return profile.displayName
  if (profile?.handle) return `@${profile.handle}`
  return null
}

// A line's headcount. `total` and not `actors.length`, because the two differ
// by design: a card carries identities for at most CARD_NAME_SLOTS of its
// people and a count of all of them.
function lineTotal(line: ActivityLine): number {
  return Math.max(line.total, line.actors.length)
}

export type CardFace = {
  did: string
  name: string
  url?: string
  // What shows while the image loads, if it fails, or if there is no avatar.
  initial: string
}

// The face pile on a card: the card's best-ranked named people, up to
// MAX_NAMES, and whether anyone is left over for the ellipsis circle. Everyone
// a line carries is already best-first, so this reads them in order.
export function cardFaces(lines: readonly ActivityLine[]): {
  faces: CardFace[]
  more: boolean
} {
  const faces: CardFace[] = []
  for (const line of lines) {
    for (const actor of line.actors) {
      if (faces.length === MAX_NAMES) break
      const name = actorName(actor)
      if (name === null) continue
      const initial = Array.from(name.replace(/^@/, ''))[0] ?? ''
      faces.push({
        did: actor.did,
        name,
        url: actor.profile?.avatar,
        initial: initial.toUpperCase(),
      })
    }
  }
  const people = lines.reduce((sum, line) => sum + lineTotal(line), 0)
  return { faces, more: people > faces.length }
}

// A line's kind to the key for each of the two shapes it can print in
// (VEN-1096). The whole clause is one entry — `'{who} is going…'`, not a name
// glued to a translated "is going" — because the verb is not the only thing
// that moves: Spanish and German put the copula and the participle in
// different places relative to the subject, and a language with no copula at
// all has nothing to glue. The count forms carry their own `{count}` for the
// same reason.
const SOLO_KEY = {
  going: 'activityLine.solo.going',
  interested: 'activityLine.solo.interested',
  posted: 'activityLine.solo.posted',
} as const

const COUNT_KEY = {
  going: 'activityLine.count.going',
  interested: 'activityLine.count.interested',
  posted: 'activityLine.count.posted',
} as const

// The text beside the pile: "Elsa Bergman is going…" for one person, or
// "44 going…" and "44 going, 3 interested…" for more. The faces say who, so a
// card with many people counts them rather than spending the line on names.
//
// The ellipsis and the ", " between counts stay here rather than going into
// the catalog: they are the shape of the list, not words, and every language
// this ships joins a list the same way. The clauses either side of them are
// translated.
export function cardPhrase(
  t: Translator,
  lines: readonly ActivityLine[],
): string {
  const present = lines.filter((line) => lineTotal(line) > 0)
  const people = present.reduce((sum, line) => sum + lineTotal(line), 0)
  if (people === 1) {
    const [line] = present
    const who = line.actors[0] ? actorName(line.actors[0]) : null
    return t(SOLO_KEY[line.kind], {
      who: who ?? t('activityLine.someone'),
    })
  }
  const counts = present.map((line) =>
    t(COUNT_KEY[line.kind], { count: lineTotal(line) }),
  )
  return `${counts.join(', ')}…`
}
