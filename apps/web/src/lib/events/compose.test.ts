import { describe, expect, it } from 'vitest'
import {
  createEventInputInputSchema,
  EVENT_MAX_AGE_DAYS_DEFAULT,
  EVENT_TAGS_MAX,
} from '@atoll/contracts'
import {
  addTag,
  composeInput,
  composeIssue,
  coverPreviewSrc,
  earliestStart,
  earliestStartFor,
  editLocation,
  EMPTY_DRAFT,
  latestStart,
  pickedInstant,
  pickPlace,
  removeTag,
  tagsAtCap,
} from './compose'
import type { ComposeDraft } from './compose'
import type { GeocodedPlace } from '@atoll/contracts'

const PLACE: GeocodedPlace = {
  label: 'Fylkingen, Torkel Knutssonsgatan 2, 118 25 Stockholm, Sweden',
  name: 'Fylkingen',
  latitude: '59.3157',
  longitude: '18.0506',
  street: 'Torkel Knutssonsgatan 2',
  locality: 'Stockholm',
  country: 'SE',
  postalCode: '118 25',
}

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

describe('pickedInstant', () => {
  it('is nothing at all when the picker is empty', () => {
    expect(pickedInstant('')).toBeUndefined()
  })

  // The picker's value has no offset, so the instant depends on the zone the
  // browser is in — which is the zone the viewer picked it in.
  it('reads the picker as a wall clock in the viewer zone', () => {
    expect(pickedInstant('2026-12-01T20:00')).toBe(
      new Date(2026, 11, 1, 20, 0).toISOString(),
    )
  })

  it('refuses a value that names no time', () => {
    expect(pickedInstant('whenever')).toBeUndefined()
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
      expect(pickedInstant(value)).toBe(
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
    const floor = Date.parse(pickedInstant(earliestStart(now)) ?? '')
    expect(floor - horizon).toBeGreaterThanOrEqual(60 * 60 * 1000)
  })
})

describe('earliestStartFor', () => {
  const NOW = new Date(2026, 10, 17, 9, 5)

  it('is the horizon while the start is the only time there is', () => {
    expect(earliestStartFor(draft(), NOW)).toBe(earliestStart(NOW))
  })

  // The horizon reads the later of the two times, so a run that began outside
  // it and ends inside it lists — and createEvent accepts it. Flooring the
  // start at the horizon anyway refuses a festival for its opening night, and
  // refuses it only here.
  it('lets the start predate the horizon once there is an end to judge', () => {
    const withEnd = draft({ endsAt: '2026-11-20T23:00' })
    const floor = earliestStartFor(withEnd, NOW)
    expect(floor < earliestStart(NOW)).toBe(true)
    expect(Number(floor.slice(0, 4))).toBe(2016)
  })

  it('is still a value the picker itself accepts', () => {
    expect(
      pickedInstant(
        earliestStartFor(draft({ endsAt: '2026-11-20T23:00' }), NOW),
      ),
    ).toBeDefined()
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
    expect(pickedInstant(latestStart(new Date(2026, 10, 17)))).toBeDefined()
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
      place: undefined,
      startsAt: undefined,
      endsAt: undefined,
      tags: [],
      image: undefined,
    })
  })

  // The same rule composeIssue reports beside the field, read here as the one
  // thing the submit button is allowed to turn on.
  it.each([
    ['an end with no start', { endsAt: '2026-12-01T23:00' }],
    [
      'an end before its start',
      { startsAt: '2026-12-01T23:00', endsAt: '2026-12-01T19:00' },
    ],
  ])('is not a request with %s', (_name, times) => {
    expect(composeInput(draft(times))).toBeNull()
  })

  it('resolves both pickers against the viewer zone', () => {
    expect(
      composeInput(
        draft({ startsAt: '2026-12-01T20:00', endsAt: '2026-12-01T23:30' }),
      ),
    ).toMatchObject({
      startsAt: new Date(2026, 11, 1, 20, 0).toISOString(),
      endsAt: new Date(2026, 11, 1, 23, 30).toISOString(),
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
        place: PLACE,
        startsAt: '2026-12-01T20:00',
        endsAt: '2026-12-02T02:00',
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

describe('composeIssue', () => {
  it('has nothing to say about a draft with no end time', () => {
    expect(composeIssue(draft({ startsAt: '2026-12-01T20:00' }))).toBeNull()
  })

  it('names the missing start when only an end was picked', () => {
    expect(composeIssue(draft({ endsAt: '2026-12-01T23:00' }))).toBe(
      'endWithoutStart',
    )
  })

  it.each([
    ['before', '2026-12-01T19:00'],
    ['equal to', '2026-12-01T20:00'],
  ])('names an end %s the start', (_name, endsAt) => {
    expect(composeIssue(draft({ startsAt: '2026-12-01T20:00', endsAt }))).toBe(
      'endBeforeStart',
    )
  })

  // A start the picker's own `min`/`max` refuses, and that the server re-checks
  // against the live horizon. Not this function's to report.
  it('says nothing about a start that names no time', () => {
    expect(
      composeIssue(draft({ startsAt: 'whenever', endsAt: '2026-12-01T23:00' })),
    ).toBeNull()
  })
})

describe('the location line and the place it resolved', () => {
  it('reads as the place name once one is picked', () => {
    expect(
      pickPlace(draft({ location: 'fylkingen sthlm' }), PLACE),
    ).toMatchObject({ location: 'Fylkingen', place: PLACE })
  })

  // A plain street address has no venue name, and the formatted line is both
  // too long for the field and wrong as the record's name for the place.
  it('keeps the typed words for a place the provider did not name', () => {
    const address = { ...PLACE, name: undefined }
    expect(
      pickPlace(draft({ location: '20 west 34th st' }), address),
    ).toMatchObject({ location: '20 west 34th st', place: address })
  })

  // The hazard this exists for: resolve one address, retype another over it,
  // and the second name would publish at the first one's coordinates.
  it('drops the pin when the line is typed over', () => {
    const picked = pickPlace(draft(), PLACE)
    expect(editLocation(picked, 'Berghain')).toMatchObject({
      location: 'Berghain',
      place: null,
    })
  })

  it('leaves a line with no pin alone', () => {
    expect(editLocation(draft(), 'Fylkingen')).toMatchObject({
      location: 'Fylkingen',
      place: null,
    })
  })
})

describe('coverPreviewSrc', () => {
  it('shows the picked cover before anything is published', () => {
    expect(
      coverPreviewSrc({ base64: 'AQIDBA==', mimeType: 'image/jpeg' }),
    ).toBe('data:image/jpeg;base64,AQIDBA==')
  })
})
