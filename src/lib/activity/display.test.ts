import { describe, expect, it } from 'vitest'
import { activityPhrase, cardAvatar } from './display'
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

describe('cardAvatar', () => {
  it('shows the first person the phrase names', () => {
    const face = actor('did:plc:e', {
      displayName: 'Elsa',
      avatar: 'https://cdn.test/e.jpg',
    })
    expect(
      cardAvatar([line('going', [actor('did:plc:x'), face, BOB])]),
    ).toEqual({ url: 'https://cdn.test/e.jpg', initial: 'E' })
  })

  it('does not borrow a later face for a named person without one', () => {
    const face = actor('did:plc:e', {
      displayName: 'Elsa',
      avatar: 'https://cdn.test/e.jpg',
    })
    expect(cardAvatar([line('going', [ALICE, face])])).toEqual({
      url: undefined,
      initial: 'A',
    })
  })

  it('looks past a line with no names, and skips the @ of a handle', () => {
    const handleOnly = actor('did:plc:h', { handle: 'hana.test' })
    expect(
      cardAvatar([
        line('going', [actor('did:plc:x')]),
        line('interested', [handleOnly]),
      ]),
    ).toEqual({ url: undefined, initial: 'H' })
  })

  it('keeps an emoji name whole', () => {
    const emoji = actor('did:plc:e', { displayName: '🌻 Elsa' })
    expect(cardAvatar([line('going', [emoji])]).initial).toBe('🌻')
  })

  it('is empty when the card names nobody', () => {
    expect(cardAvatar([line('going', [actor('did:plc:x')], 4)])).toEqual({
      initial: '',
    })
  })
})

describe('activityPhrase', () => {
  it('names the actor by display name, then handle, then Someone', () => {
    expect(activityPhrase(line('going', [ALICE]))).toBe('Alice is going to:')
    expect(
      activityPhrase(
        line('interested', [actor('did:plc:a', { handle: 'a.test' })]),
      ),
    ).toBe('@a.test is interested in:')
    expect(activityPhrase(line('going', [actor('did:plc:a')]))).toBe(
      'Someone is going to:',
    )
  })

  it('phrases a quoting post about the actor (VEN-867)', () => {
    expect(activityPhrase(line('posted', [ALICE]))).toBe('Alice posted about:')
    expect(activityPhrase(line('posted', [actor('did:plc:a')]))).toBe(
      'Someone posted about:',
    )
  })

  it('lists the people on a grouped card, and agrees the verb (VEN-1017)', () => {
    expect(activityPhrase(line('going', [ALICE, BOB]))).toBe(
      'Alice and Bob are going to:',
    )
    expect(activityPhrase(line('going', [ALICE, BOB, CARA]))).toBe(
      'Alice, Bob and Cara are going to:',
    )
    expect(activityPhrase(line('interested', [ALICE, BOB]))).toBe(
      'Alice and Bob are interested in:',
    )
    expect(activityPhrase(line('posted', [ALICE, BOB]))).toBe(
      'Alice and Bob posted about:',
    )
  })

  it('counts the people past the third rather than naming them', () => {
    // Four people, so the verb agrees with the whole subject phrase — "and
    // 1 other are going", not the singular the trailing "1 other" suggests.
    expect(activityPhrase(line('going', [ALICE, BOB, CARA, DIRK]))).toBe(
      'Alice, Bob, Cara and 1 other are going to:',
    )
    expect(
      activityPhrase(
        line('going', [
          ALICE,
          BOB,
          CARA,
          DIRK,
          actor('did:plc:e', { handle: 'e.test' }),
        ]),
      ),
    ).toBe('Alice, Bob, Cara and 2 others are going to:')
  })

  it('spends its name slots on actors it could resolve, in order', () => {
    // An unresolved DID has no name to print, so it must not take a slot
    // from someone further down the card who does — and three unnamed
    // actors must never read as "Someone, Someone and Someone".
    expect(
      activityPhrase(
        line('going', [actor('did:plc:x'), actor('did:plc:y'), ALICE]),
      ),
    ).toBe('Alice and 2 others are going to:')
    expect(
      activityPhrase(line('going', [actor('did:plc:x'), actor('did:plc:y')])),
    ).toBe('2 people are going to:')
    expect(activityPhrase(line('going', [actor('did:plc:x')]))).toBe(
      'Someone is going to:',
    )
  })

  it('counts everyone the line is about, not just the names it carries', () => {
    // A card holds identities for at most CARD_NAME_SLOTS of its people and
    // an exact count of all of them, so a 400-RSVP event prints three names
    // and says 397 — reading actors.length would say "1 other".
    expect(
      activityPhrase({
        kind: 'going',
        actors: [ALICE, BOB, CARA, DIRK],
        total: 400,
      }),
    ).toBe('Alice, Bob, Cara and 397 others are going to:')
    expect(
      activityPhrase({ kind: 'interested', actors: [ALICE], total: 2 }),
    ).toBe('Alice and 1 other are interested in:')
  })

  it('counts a card whose names were all past the resolve budget', () => {
    // activityActorDids stops at a page-wide maximum, so a card deep in the
    // page can carry a total and no identities at all. It says how many
    // rather than rendering nothing.
    expect(activityPhrase({ kind: 'going', actors: [], total: 7 })).toBe(
      '7 people are going to:',
    )
    expect(activityPhrase({ kind: 'going', actors: [], total: 1 })).toBe(
      'Someone is going to:',
    )
  })

  it('never lets a stale total understate the names in hand', () => {
    // Defensive: the two travel together in one payload, and a phrase that
    // printed four names over "and -1 others" would be gibberish.
    expect(
      activityPhrase({ kind: 'going', actors: [ALICE, BOB], total: 1 }),
    ).toBe('Alice and Bob are going to:')
  })

  it('points its colon at the event only on the card’s last line', () => {
    // A card with a going line and an interested line used to stack two
    // colons, and the first pointed at the second sentence rather than at
    // the quoted event below both.
    // And drops its preposition with it: "Alice is going to, Bob is
    // interested in:" reads on first pass as Alice going to Bob.
    expect(activityPhrase(line('going', [ALICE]), false)).toBe(
      'Alice is going,',
    )
    expect(activityPhrase(line('interested', [BOB]), false)).toBe(
      'Bob is interested,',
    )
    expect(activityPhrase(line('posted', [BOB]), false)).toBe('Bob posted,')
    // Plural agreement survives the shorter form.
    expect(activityPhrase(line('going', [ALICE, BOB]), false)).toBe(
      'Alice and Bob are going,',
    )
    // The default is the common card: one line, against the event.
    expect(activityPhrase(line('going', [ALICE]))).toBe('Alice is going to:')
  })

  it('reads sanely if ever handed no actors at all', () => {
    // Not reachable through joinActivity — a card exists only because
    // someone did something — but a phrase that renders "0 people are" on
    // the way there would be the worst possible way to find out.
    expect(activityPhrase({ kind: 'going', actors: [], total: 0 })).toBe(
      'Someone is going to:',
    )
  })
})
