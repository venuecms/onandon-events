import { describe, expect, it } from 'vitest'
import { defaultTranslator as t } from '#/lib/i18n/translate'
import { cardFaces, cardPhrase } from './display'
import type { ActivityActor, ActivityKind } from './types'

function actor(
  did: string,
  profile: ActivityActor['profile'] = null,
): ActivityActor {
  return { did, profile }
}

const ALICE = actor('did:plc:a', {
  displayName: 'Alice',
  handle: 'alice.test',
})
const BOB = actor('did:plc:b', { displayName: 'Bob', handle: 'bob.test' })
const CARA = actor('did:plc:c', { displayName: 'Cara', handle: 'cara.test' })
const DIRK = actor('did:plc:d', { displayName: 'Dirk', handle: 'dirk.test' })

// A line whose resolved actors are all of its people — the common card, where
// the page fetched a name for everyone on it.
function line(
  kind: ActivityKind,
  actors: ActivityActor[],
  total = actors.length,
) {
  return { kind, actors, total }
}

describe('cardFaces', () => {
  const face = actor('did:plc:e', {
    displayName: 'Elsa',
    avatar: 'https://cdn.test/e.jpg',
  })

  it('shows one face and no ellipsis for one person', () => {
    expect(cardFaces([line('going', [face])])).toEqual({
      faces: [
        {
          did: 'did:plc:e',
          name: 'Elsa',
          url: 'https://cdn.test/e.jpg',
          initial: 'E',
        },
      ],
      more: false,
    })
  })

  it('shows four faces and no ellipsis for exactly four people', () => {
    const { faces, more } = cardFaces([line('going', [ALICE, BOB, CARA, DIRK])])
    expect(faces.map((f) => f.name)).toEqual(['Alice', 'Bob', 'Cara', 'Dirk'])
    expect(more).toBe(false)
  })

  it('caps at four faces and adds the ellipsis for a fifth person', () => {
    const { faces, more } = cardFaces([
      line('going', [ALICE, BOB, CARA, DIRK, face]),
    ])
    expect(faces.map((f) => f.name)).toEqual(['Alice', 'Bob', 'Cara', 'Dirk'])
    expect(more).toBe(true)
  })

  it('counts people the card carries no identity for', () => {
    const { faces, more } = cardFaces([line('going', [ALICE], 44)])
    expect(faces).toHaveLength(1)
    expect(more).toBe(true)
  })

  it('fills the pile across lines', () => {
    const { faces, more } = cardFaces([
      line('going', [ALICE]),
      line('interested', [BOB, DIRK]),
    ])
    expect(faces.map((f) => f.name)).toEqual(['Alice', 'Bob', 'Dirk'])
    expect(more).toBe(false)
  })

  it('stops at the cap mid-line and counts the rest', () => {
    const { faces, more } = cardFaces([
      line('going', [ALICE, BOB, CARA]),
      line('interested', [DIRK, face]),
    ])
    expect(faces.map((f) => f.name)).toEqual(['Alice', 'Bob', 'Cara', 'Dirk'])
    expect(more).toBe(true)
  })

  it('skips the @ of a handle and keeps an emoji whole in the initial', () => {
    const handle = actor('did:plc:h', { handle: 'hana.test' })
    const emoji = actor('did:plc:s', { displayName: '🌻 Sol' })
    const { faces } = cardFaces([line('going', [handle, emoji])])
    expect(faces.map((f) => f.initial)).toEqual(['H', '🌻'])
  })
})

describe('cardPhrase', () => {
  it('names one person', () => {
    expect(cardPhrase(t, [line('going', [ALICE])])).toBe('Alice is going…')
    expect(cardPhrase(t, [line('interested', [ALICE])])).toBe(
      'Alice is interested…',
    )
    expect(cardPhrase(t, [line('posted', [ALICE])])).toBe('Alice posted…')
  })

  it('falls back to Someone when one person has no resolved name', () => {
    expect(cardPhrase(t, [line('going', [], 1)])).toBe('Someone is going…')
  })

  it('counts more than one person, from the total', () => {
    expect(cardPhrase(t, [line('going', [ALICE, BOB], 44)])).toBe('44 going…')
  })

  it('counts each kind on a mixed card', () => {
    expect(
      cardPhrase(t, [line('going', [ALICE], 44), line('interested', [BOB], 3)]),
    ).toBe('44 going, 3 interested…')
  })

  it('counts rather than names one person on each of two lines', () => {
    expect(
      cardPhrase(t, [line('going', [ALICE]), line('interested', [BOB])]),
    ).toBe('1 going, 1 interested…')
  })
})
