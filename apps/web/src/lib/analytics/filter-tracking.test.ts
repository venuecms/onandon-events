import { describe, expect, it } from 'vitest'
import {
  INITIAL_FILTER_TRACKING,
  intentLanded,
  requestFilters,
  resolveFilters,
  searchSignature,
} from './filter-tracking'
import { geoFilterPatch, toEventFilters } from '#/lib/events/filter'
import type { FilterIntent, FilterTracking } from './filter-tracking'
import type { EventFilters } from '#/lib/events/types'

// Like the hook, resolveFilters runs only when the filter signature changes.
function session(
  steps: Array<
    | { apply: Partial<EventFilters> }
    | { clear: true }
    | { resolve: EventFilters }
  >,
  initial: EventFilters = {},
) {
  let state: FilterTracking = INITIAL_FILTER_TRACKING
  let search = initial
  let lastSeen: string | null = null
  const reported: EventFilters[] = []

  const effect = () => {
    const signature = searchSignature(search)
    if (signature === lastSeen) return
    lastSeen = signature
    const out = resolveFilters(state, search)
    state = out.state
    if (out.report) reported.push(search)
  }

  effect()

  for (const step of steps) {
    if ('resolve' in step) {
      search = step.resolve
      effect()
      continue
    }
    const intent: FilterIntent =
      'clear' in step ? { kind: 'clear' } : { kind: 'patch', patch: step.apply }
    state = requestFilters(state, intent, search)
  }
  return reported
}

describe('a viewer using the filters', () => {
  it('reports one event per applied change', () => {
    expect(
      session([
        { apply: { tag: ['jazz'] } },
        { resolve: { tag: ['jazz'] } },
        { apply: { tag: ['drone'] } },
        { resolve: { tag: ['drone'] } },
      ]),
    ).toEqual([{ tag: ['jazz'] }, { tag: ['drone'] }])
  })

  it('reports two different searches of similar length as two events', () => {
    expect(
      session([
        { apply: { q: 'jazz' } },
        { resolve: { q: 'jazz' } },
        { apply: { q: 'funk' } },
        { resolve: { q: 'funk' } },
      ]),
    ).toEqual([{ q: 'jazz' }, { q: 'funk' }])
  })

  it('does not lose an in-flight change to a no-op apply behind it', () => {
    expect(
      session([
        { apply: { tag: ['jazz'] } }, // real change, in flight
        { apply: { q: '' } }, // no-op against the URL as it stands
        { resolve: { tag: ['jazz'] } }, // the first one lands
      ]),
    ).toEqual([{ tag: ['jazz'] }])
  })

  it('reports Clear', () => {
    expect(
      session([{ clear: true }, { resolve: {} }], { tag: ['jazz'] }),
    ).toEqual([{}])
  })

  it('keeps the intent through the renders before the navigation lands', () => {
    expect(
      session([
        { apply: { tag: ['jazz'] } },
        { resolve: {} }, // still the old filters
        { resolve: { tag: ['jazz'] } }, // the navigation lands
      ]),
    ).toEqual([{ tag: ['jazz'] }])
  })
})

describe('what must never report', () => {
  it('mount, however filtered the URL arrived', () => {
    expect(session([], { tag: ['jazz'] })).toEqual([])
  })

  it('back and forward', () => {
    expect(
      session([{ resolve: { tag: ['jazz'] } }, { resolve: {} }], {
        tag: ['drone'],
      }),
    ).toEqual([])
  })

  it('an apply the URL already satisfies', () => {
    expect(
      session([{ apply: { tag: ['jazz'] } }, { resolve: { tag: ['jazz'] } }], {
        tag: ['jazz'],
      }),
    ).toEqual([])
  })

  it('a later change after a no-op apply whose patch matches anything', () => {
    expect(
      session([{ apply: { q: '' } }, { resolve: { tag: ['drone'] } }], {
        tag: ['jazz'],
      }),
    ).toEqual([])
  })

  it('back/forward after a no-op apply', () => {
    expect(
      session(
        [
          { apply: { tag: ['jazz'] } }, // no-op: already ?tag=jazz
          { resolve: { tag: ['jazz'] } },
          { resolve: { q: 'something' } }, // back/forward
        ],
        { tag: ['jazz'] },
      ),
    ).toEqual([])
  })

  it('back/forward after an apply that was superseded', () => {
    expect(
      session([
        { apply: { tag: ['jazz'] } },
        { resolve: { tag: ['drone'] } }, // superseded — spends the intent
        { resolve: { tag: ['jazz'] } }, // forward onto the same value
      ]),
    ).toEqual([])
  })

  it('a resolve that changes nothing', () => {
    expect(
      session([{ resolve: { tag: ['jazz'] } }], { tag: ['jazz'] }),
    ).toEqual([])
  })
})

describe('searchSignature', () => {
  it('ignores key order and absent-versus-undefined', () => {
    expect(searchSignature({ tag: ['jazz'], q: 'a' })).toBe(
      searchSignature({ q: 'a', tag: ['jazz'] }),
    )
    expect(searchSignature({ tag: ['jazz'] })).toBe(
      searchSignature({ tag: ['jazz'], q: undefined }),
    )
  })

  it('distinguishes a value from the same value under another filter', () => {
    expect(searchSignature({ tag: ['jazz'] })).not.toBe(
      searchSignature({ artist: 'jazz' }),
    )
  })

  it('changes for every filter the router can produce', () => {
    const keys = Object.keys(toEventFilters({})) as Array<keyof EventFilters>
    expect(keys.length).toBeGreaterThan(0)
    const base = searchSignature({})
    for (const key of keys) {
      const search = toEventFilters({ [key]: 1 })
      expect(searchSignature(search), key).not.toBe(base)
    }
  })
})

describe('intentLanded', () => {
  it('ignores filters the patch did not set', () => {
    expect(
      intentLanded(
        { kind: 'patch', patch: { tag: ['jazz'] } },
        { tag: ['jazz'], artist: 'Jon', lat: 52.5, lng: 13.4 },
      ),
    ).toBe(true)
  })

  it('normalizes the patch, because controls pass raw values', () => {
    expect(
      intentLanded({ kind: 'patch', patch: { q: 'jaz ' } }, { q: 'jaz' }),
    ).toBe(true)
    expect(intentLanded({ kind: 'patch', patch: { mode: 'all' } }, {})).toBe(
      true,
    )
  })

  it('lands a numeric patch, so geo and radius changes are not stuck', () => {
    expect(
      intentLanded(
        { kind: 'patch', patch: { radius: 25 } },
        { radius: 25, lat: 52.5, lng: 13.4 },
      ),
    ).toBe(true)
  })

  it('lands a geolocation pick, whose coordinates arrive off the grid', () => {
    const patch = geoFilterPatch(59.3329123, 18.0686987)

    expect(intentLanded({ kind: 'patch', patch }, { ...patch })).toBe(true)
  })

  it('treats a patch that clears a filter as landed once it is gone', () => {
    expect(
      intentLanded(
        { kind: 'patch', patch: { lat: undefined, lng: undefined } },
        { tag: ['jazz'] },
      ),
    ).toBe(true)
  })

  it('reads Clear as landed only once no filter is left in force', () => {
    expect(intentLanded({ kind: 'clear' }, {})).toBe(true)
    expect(intentLanded({ kind: 'clear' }, { tag: ['jazz'] })).toBe(false)
    expect(intentLanded({ kind: 'clear' }, { lat: 59.33, lng: 18.06 })).toBe(
      false,
    )
    expect(intentLanded({ kind: 'clear' }, { radius: 250 })).toBe(true)
  })
})
