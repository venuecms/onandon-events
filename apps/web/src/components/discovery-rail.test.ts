import { describe, expect, it } from 'vitest'
import { suggestionsRead } from '#/components/discovery-rail'

// The rail's two silent failures. Neither is a crash and neither shows up in a
// screenshot taken a moment later: one paints the wrong ranking and corrects
// itself, the other collapses the panel and then fills it.

const ROWS = { suggestions: ['a'] }

/** On screen, nothing cached, the read running — the ordinary first paint. */
const LOADING = {
  cached: undefined,
  fetching: true,
  enabled: true,
  waitingOnViewport: false,
  waitingForAccount: false,
}

describe('what the suggestions panel reads', () => {
  it('shows the skeleton while the read is in flight', () => {
    expect(suggestionsRead(LOADING)).toEqual({
      candidates: undefined,
      pending: true,
    })
  })

  it('shows the rows it has', () => {
    expect(
      suggestionsRead({ ...LOADING, cached: ROWS, fetching: false }),
    ).toEqual({ candidates: ROWS, pending: false })
  })

  // A disabled query still serves whatever is in its key, and while the
  // account's half is outstanding that key is the one for no region: the
  // global ranking a viewer signed out on this device a moment ago. Reading it
  // is the paint-then-replace the wait exists to prevent. The viewer's follows
  // are the other half of that wait — the rows carry Follow pills this side of
  // the wire, so painting them early offers Follow for a venue already
  // followed and then takes the row away.
  it('ignores the cached rows while it waits for the account', () => {
    const read = suggestionsRead({
      ...LOADING,
      cached: ROWS,
      fetching: false,
      waitingForAccount: true,
    })

    expect(read.candidates).toBeUndefined()
    expect(read.pending).toBe(true)
  })

  // The query is disabled during that wait, so `fetching` is false: counting
  // only the fetch would leave the panel rendering nothing — a collapsed rail,
  // then a skeleton, then rows.
  it('counts the wait as pending even though nothing is fetching', () => {
    expect(
      suggestionsRead({
        ...LOADING,
        fetching: false,
        waitingForAccount: true,
      }).pending,
    ).toBe(true)
  })

  it('reports an answered read with no rows as nothing to draw', () => {
    expect(
      suggestionsRead({
        ...LOADING,
        cached: { suggestions: [] },
        fetching: false,
      }),
    ).toEqual({ candidates: { suggestions: [] }, pending: false })
  })

  // Below xl the reads never ran, and a rail that is never painted must not
  // claim to be loading: the whole aside returns null instead.
  it('is not pending off screen, whatever the region says', () => {
    expect(
      suggestionsRead({
        ...LOADING,
        fetching: false,
        enabled: false,
        waitingForAccount: true,
      }),
    ).toEqual({ candidates: undefined, pending: false })
  })

  // An unobserved viewport is a wait rather than a blank: the alternative is
  // one painted frame of no rail before the media query answers.
  it('is pending while the viewport is unknown', () => {
    expect(
      suggestionsRead({
        ...LOADING,
        fetching: false,
        enabled: false,
        waitingOnViewport: true,
      }).pending,
    ).toBe(true)
  })
})
