import { describe, expect, it } from 'vitest'
import { defaultTranslator as t } from '#/lib/i18n/translate'
import { mapCoverageNote, mapScopeNote } from './coverage'

// Asserted in English, which is what `defaultTranslator` renders: the point of
// these cases is the branch each payload takes and the plural form it lands
// on, not the Swedish for it — messages/parity.test.ts is what holds the other
// four languages to the same shape.

describe('mapCoverageNote', () => {
  it('blames the filters only when there are filters', () => {
    const empty = { matched: 0, plottable: 0, plotted: 0 }
    expect(mapCoverageNote(t, empty, true)).toBe(
      'No events match these filters.',
    )
    // An unfiltered empty index is a cold start, not a bad query.
    expect(mapCoverageNote(t, empty, false)).toBe(
      'No events in the index yet — check back soon.',
    )
  })

  it('explains an empty map that has matches behind it', () => {
    // The common failure to pre-empt: records without coordinates are the
    // rule, so an empty map is usually data, not a bug.
    expect(
      mapCoverageNote(t, { matched: 48, plottable: 0, plotted: 0 }, true),
    ).toBe('None of the 48 matching events publish map coordinates.')
  })

  it('reports full coverage without a confusing ratio', () => {
    expect(
      mapCoverageNote(t, { matched: 12, plottable: 12, plotted: 12 }, true),
    ).toBe('All 12 matching events are on the map.')
  })

  it('reports partial coverage', () => {
    expect(
      mapCoverageNote(t, { matched: 40, plottable: 9, plotted: 9 }, true),
    ).toBe('9 of 40 matching events have map coordinates.')
  })

  it('does not call events "matching" when nothing is being matched', () => {
    // On an unfiltered map "3 of 48 matching events" invites the question
    // "matching what?" — these are just the events in the index.
    expect(
      mapCoverageNote(t, { matched: 48, plottable: 3, plotted: 3 }, false),
    ).toBe('3 of 48 events have map coordinates.')
    expect(
      mapCoverageNote(t, { matched: 48, plottable: 0, plotted: 0 }, false),
    ).toBe('None of the 48 events publish map coordinates.')
    expect(
      mapCoverageNote(t, { matched: 12, plottable: 12, plotted: 12 }, false),
    ).toBe('All 12 events are on the map.')
    expect(
      mapCoverageNote(t, { matched: 1, plottable: 1, plotted: 1 }, false),
    ).toBe('The one event is on the map.')
  })

  it('reads correctly for a single match', () => {
    expect(
      mapCoverageNote(t, { matched: 1, plottable: 0, plotted: 0 }, true),
    ).toBe('The one matching event publishes no map coordinates.')
    expect(
      mapCoverageNote(t, { matched: 1, plottable: 1, plotted: 1 }, true),
    ).toBe('The one matching event is on the map.')
  })
})

describe('mapScopeNote', () => {
  it('says the followed map is the viewer\u2019s own', () => {
    expect(
      mapScopeNote(t, { scope: 'followed', total: 900, matched: 12 }, false),
    ).toBe('Events from venues you follow.')
    expect(
      mapScopeNote(t, { scope: 'followed', total: 900, matched: 3 }, true),
    ).toBe('Events from venues you follow. 3 match these filters.')
  })

  it('gives the index size on the public map', () => {
    expect(
      mapScopeNote(t, { scope: 'all', total: 900, matched: 3 }, true),
    ).toBe(
      '900 events aggregated from the open social web. 3 match these filters.',
    )
    expect(
      mapScopeNote(
        t,
        { scope: 'needs-location', total: 900, matched: 0 },
        false,
      ),
    ).toBe('900 events aggregated from the open social web.')
  })
})

// VEN-1096 review follow-up: the partial-coverage sentence's verb agrees with
// the *plotted* count, so that is what plural selection reads. Selecting on
// the matched total printed "1 von 5 … haben" in German and the singular for
// several in Slovak, and left the `one` form unreachable — the total is always
// 2 or more by the time this branch runs.
describe('mapCoverageNote: the verb agrees with the plotted count', () => {
  const partial = { matched: 5, plottable: 1, plotted: 1 }

  it('uses the singular when one event is on the map', () => {
    expect(mapCoverageNote(t, partial, true)).toBe(
      '1 of 5 matching events has map coordinates.',
    )
    expect(mapCoverageNote(t, partial, false)).toBe(
      '1 of 5 events has map coordinates.',
    )
  })

  it('uses the plural when several are', () => {
    expect(
      mapCoverageNote(t, { matched: 40, plottable: 9, plotted: 9 }, true),
    ).toBe('9 of 40 matching events have map coordinates.')
  })
})
