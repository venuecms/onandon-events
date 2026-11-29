import { MAX_NAMES } from './types'
import type { Translator } from '#/lib/i18n/translate'
import type { ActivityActor, ActivityLine } from './types'

function actorName(actor: ActivityActor): string | null {
  const profile = actor.profile
  if (profile?.displayName) return profile.displayName
  if (profile?.handle) return `@${profile.handle}`
  return null
}

// `total`, not `actors.length`: a card carries at most CARD_NAME_SLOTS
// identities but counts everyone.
function lineTotal(line: ActivityLine): number {
  return Math.max(line.total, line.actors.length)
}

export type CardFace = {
  did: string
  name: string
  url?: string
  initial: string
}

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

// Whole clauses, not a name glued to a verb: word order differs across
// languages.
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
