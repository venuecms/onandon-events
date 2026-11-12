import { describe, expect, it } from 'vitest'
import {
  INITIAL_FILTER_TRACKING,
  intentLanded,
  requestFilters,
  resolveFilters,
  searchSignature,
} from './filter-tracking'
import { toEventFilters } from '#/lib/events/filter'
import type { FilterIntent, FilterTracking } from './filter-tracking'
import type { EventFilters } from '#/lib/events/types'

// A route session: the sequence of things that happen to one mounted feed.
// `apply`/`clear` are the viewer using a control; `resolve` is the router
// handing down a new search (from that navigation, or from back/forward).
// Returns the filter states that got reported, in order.
//
// It models the hook faithfully in the one way that matters: the hook's
// effect is keyed on the filter signature, so a resolve whose filters are
// unchanged does *not* call resolveFilters. A harness that called it on
// every resolve would spend intents the real hook leaves outstanding, and
// would pass over the exact latch this design exists to prevent.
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

  // Mount: the route resolves its first search before anything is applied.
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
    // The bug this exists for: change detection used to run on the reported
    // payload, which coarsens the query to a length bucket so typed text
    // never leaves the browser. "jazz" and "funk" share a bucket, so the
    // second search reported nothing and search use was undercounted.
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
    // Two applies inside one navigation window — a debounced query landing
    // just as a facet is picked. The second is judged against the filters
    // still in the URL, so it reads as a no-op; if that cleared the first
    // one's intent, the change the viewer really made would go unreported.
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
    // The route re-renders while the loader runs, resolving the filters it
    // still has. That must neither report (nothing changed) nor discard the
    // intent — discarding it would lose the event when the change arrives.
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
    // A shared link to /events?tag=jazz is not someone filtering.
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
    // Pressing Search with the query already applied, or re-picking the
    // facet value already set.
    expect(
      session([{ apply: { tag: ['jazz'] } }, { resolve: { tag: ['jazz'] } }], {
        tag: ['jazz'],
      }),
    ).toEqual([])
  })

  it('a later change after a no-op apply whose patch matches anything', () => {
    // The sharpest version of the latch, and a reachable one: pressing
    // Search with an empty box patches `{ q: '' }`, which normalizes to
    // `q: undefined` and so "lands" on *any* later search without a query.
    // Recorded, it would sit outstanding — the no-op produces no signature
    // change for the hook's effect to run on — and then the next filter
    // change of any kind would satisfy it and report as a search nobody ran.
    expect(
      session([{ apply: { q: '' } }, { resolve: { tag: ['drone'] } }], {
        tag: ['jazz'],
      }),
    ).toEqual([])
  })

  it('back/forward after a no-op apply', () => {
    // The regression the intent design exists for. A plain "I just applied
    // something" flag latches here: the no-op produces no change to consume
    // it, so the next back navigation inherits it and reports a filter
    // nobody applied.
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
    // The intent never landed because the URL went elsewhere. That first
    // real change spends it, so a later navigation that happens to satisfy
    // it cannot report.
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
    // Derived from the object rather than a key list precisely so this holds
    // for a filter added later: one that did not reach the signature would
    // be a filter whose use is never reported.
    const keys = Object.keys(toEventFilters({})) as Array<keyof EventFilters>
    expect(keys.length).toBeGreaterThan(0)
    const base = searchSignature({})
    for (const key of keys) {
      // A value that survives both normalizers (cleanParam keeps the string,
      // numberParam keeps the number), so each key really is exercised.
      const search = toEventFilters({ [key]: 1 })
      expect(searchSignature(search), key).not.toBe(base)
    }
  })
})

describe('intentLanded', () => {
  it('ignores filters the patch did not set', () => {
    // A control patches one key; the rest of the URL rides along untouched
    // and must not make the intent look superseded.
    expect(
      intentLanded(
        { kind: 'patch', patch: { tag: ['jazz'] } },
        { tag: ['jazz'], artist: 'Jon', lat: 52.5, lng: 13.4 },
      ),
    ).toBe(true)
  })

  it('normalizes the patch, because controls pass raw values', () => {
    // The search box patches whatever is in the input and the mode select
    // patches its "all" sentinel; `search` has already been through
    // toEventFilters. Comparing raw against normalized would never match.
    expect(
      intentLanded({ kind: 'patch', patch: { q: 'jaz ' } }, { q: 'jaz' }),
    ).toBe(true)
    expect(intentLanded({ kind: 'patch', patch: { mode: 'all' } }, {})).toBe(
      true,
    )
  })

  it('lands a numeric patch, so geo and radius changes are not stuck', () => {
    // numberParam keeps numbers as numbers; a patch compared as a string
    // would never match and the radius picker would report nothing.
    expect(
      intentLanded(
        { kind: 'patch', patch: { radius: 25 } },
        { radius: 25, lat: 52.5, lng: 13.4 },
      ),
    ).toBe(true)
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
    // The location among them, which since VEN-1085 lands from the store
    // rather than from a URL: the clear the control reports is a stored
    // Anywhere, and until that is what the merged filters say, it has not.
    expect(intentLanded({ kind: 'clear' }, { lat: 59.33, lng: 18.06 })).toBe(
      false,
    )
    // A radius with nothing to size is not a filter in force — it cannot
    // reach these filters on its own any more, since the store writes the
    // whole triple or none of it.
    expect(intentLanded({ kind: 'clear' }, { radius: 250 })).toBe(true)
  })
})
