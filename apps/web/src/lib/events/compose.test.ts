import { describe, expect, it } from 'vitest'
import {
  createEventInputInputSchema,
  EVENT_MAX_AGE_DAYS_DEFAULT,
  EVENT_TAGS_MAX,
} from '@atoll/contracts'
import {
  addTag,
  composeInput,
  coverPreviewSrc,
  earliestStart,
  EMPTY_DRAFT,
  latestStart,
  removeTag,
  startsAtInstant,
  tagsAtCap,
} from './compose'
import type { ComposeDraft } from './compose'

function draft(overrides: Partial<ComposeDraft> = {}): ComposeDraft {
  return { ...EMPTY_DRAFT, name: 'Drone night', ...overrides }
}

describe('tag chips', () => {
  it('adds what was typed, without its hash', () => {
    expect(addTag([], ' #Drone ')).toEqual(['Drone'])
  })

  it('keeps a tag that only differs in case as the one chip it is', () => {
    expect(addTag(['Drone'], 'drone')).toEqual(['Drone'])
  })

  it('ignores a blank entry', () => {
    expect(addTag(['Drone'], '  #  ')).toEqual(['Drone'])
  })

  it('stops at the cap the schema enforces', () => {
    const full = Array.from({ length: EVENT_TAGS_MAX }, (_, i) => `t${i}`)
    expect(tagsAtCap(full)).toBe(true)
    expect(addTag(full, 'one-more')).toEqual(full)
  })

  it('removes the chip that was pressed', () => {
    expect(removeTag(['Drone', 'Noise'], 'Drone')).toEqual(['Noise'])
  })
})

describe('startsAtInstant', () => {
  it('is nothing at all when the picker is empty', () => {
    expect(startsAtInstant('')).toBeUndefined()
  })

  // The picker's value has no offset, so the instant depends on the zone the
  // browser is in — which is the zone the viewer picked it in.
  it('reads the picker as a wall clock in the viewer zone', () => {
    expect(startsAtInstant('2026-12-01T20:00')).toBe(
      new Date(2026, 11, 1, 20, 0).toISOString(),
    )
  })

  it('refuses a value that names no time', () => {
    expect(startsAtInstant('whenever')).toBeUndefined()
  })
})

describe('earliestStart', () => {
  // The bound is the index's horizon, written the way a datetime-local input
  // compares `min`: a zero-padded local wall clock with no zone. Asserted as a
  // round trip rather than against a literal, because the literal would be the
  // suite's own timezone — and a month back crosses a DST boundary in most of
  // them.
  it.each([
    ['a date that needs no padding', new Date(2026, 10, 17, 9, 5)],
    ['one where every field does', new Date(2026, 1, 3, 4, 5)],
  ])(
    'answers the picker floor as the picker spells it, for %s',
    (_name, now) => {
      const value = earliestStart(now)
      expect(value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
      expect(startsAtInstant(value)).toBe(
        new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000).toISOString(),
      )
    },
  )

  // The server re-checks the horizon against the clock at submit time, so the
  // earliest date the picker offers has to still be inside it after the viewer
  // has filled in the rest of the form.
  it('leaves slack inside the horizon the server enforces', () => {
    const now = new Date(2026, 10, 17, 9, 5)
    const horizon =
      now.getTime() - EVENT_MAX_AGE_DAYS_DEFAULT * 24 * 60 * 60 * 1000
    const floor = Date.parse(startsAtInstant(earliestStart(now)) ?? '')
    expect(floor - horizon).toBeGreaterThanOrEqual(60 * 60 * 1000)
  })
})

describe('latestStart', () => {
  // A slipped digit in the year field gives `+020267-…`, which the contract
  // refuses as no date at all — so the ceiling is where the viewer can see it.
  it('is years ahead, in the same form as the floor', () => {
    const now = new Date(2026, 10, 17, 9, 5)
    const value = latestStart(now)
    expect(value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
    expect(value > earliestStart(now)).toBe(true)
    expect(Number(value.slice(0, 4))).toBe(2036)
  })

  // The ceiling has to be a date the input can parse, or the browser ignores
  // it and the constraint it exists to apply never runs.
  it('is a value the picker itself accepts', () => {
    expect(startsAtInstant(latestStart(new Date(2026, 10, 17)))).toBeDefined()
  })
})

describe('composeInput', () => {
  it('is not a request until there is a title', () => {
    expect(composeInput({ ...EMPTY_DRAFT, name: '   ' })).toBeNull()
  })

  it('sends a title-only event with nothing it does not have', () => {
    expect(composeInput(draft())).toEqual({
      name: 'Drone night',
      description: undefined,
      location: undefined,
      startsAt: undefined,
      tags: [],
      image: undefined,
    })
  })

  it('trims what was typed and normalizes the chips', () => {
    expect(
      composeInput(
        draft({
          name: '  Drone night  ',
          description: '  Four hours of it ',
          location: ' Fylkingen ',
          tags: ['#Drone', 'drone'],
        }),
      ),
    ).toMatchObject({
      name: 'Drone night',
      description: 'Four hours of it',
      location: 'Fylkingen',
      tags: ['Drone'],
    })
  })

  // The form and the schema are the same contract seen from two sides: a draft
  // the form accepts must not be one the server rejects.
  it('produces a request the contract accepts', () => {
    const input = composeInput(
      draft({
        description: 'Four hours of it',
        location: 'Fylkingen, Stockholm',
        startsAt: '2026-12-01T20:00',
        tags: ['drone', 'noise'],
        cover: {
          base64: 'AQIDBA==',
          mimeType: 'image/jpeg',
          width: 1600,
          height: 900,
        },
      }),
    )
    expect(createEventInputInputSchema.parse(input)).toEqual(input)
  })
})

describe('coverPreviewSrc', () => {
  it('shows the picked cover before anything is published', () => {
    expect(
      coverPreviewSrc({ base64: 'AQIDBA==', mimeType: 'image/jpeg' }),
    ).toBe('data:image/jpeg;base64,AQIDBA==')
  })
})
