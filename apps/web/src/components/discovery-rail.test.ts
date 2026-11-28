import { describe, expect, it } from 'vitest'
import { accountHalfOf, suggestionsRead } from '#/components/discovery-rail'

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
  accountHalf: 'ready',
} as const

describe('what the suggestions panel reads', () => {
  it('shows the skeleton while the read is in flight', () => {
    expect(suggestionsRead(LOADING)).toEqual({
      candidates: undefined,
      pending: true,
      pills: true,
    })
  })

  it('shows the rows it has', () => {
    expect(
      suggestionsRead({ ...LOADING, cached: ROWS, fetching: false }),
    ).toEqual({ candidates: ROWS, pending: false, pills: true })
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
      accountHalf: 'outstanding',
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
        accountHalf: 'outstanding',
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
    ).toEqual({ candidates: { suggestions: [] }, pending: false, pills: true })
  })

  // Below xl the reads never ran, and a rail that is never painted must not
  // claim to be loading: the whole aside returns null instead.
  it('is not pending off screen, whatever the region says', () => {
    expect(
      suggestionsRead({
        ...LOADING,
        fetching: false,
        enabled: false,
        accountHalf: 'outstanding',
      }),
    ).toEqual({ candidates: undefined, pending: false, pills: false })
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

  // The viewer half answered for somebody else, or not at all: a read that
  // degrades rather than fails, an entry left by another tab's account. The
  // rows are public and still worth showing — what cannot be shown is a pill,
  // which without the viewer's follows offers Follow for a venue they already
  // follow and takes the row away when pressed.
  it('shows the rows without pills when the account half is unread', () => {
    expect(
      suggestionsRead({
        ...LOADING,
        cached: ROWS,
        fetching: false,
        accountHalf: 'unread',
      }),
    ).toEqual({ candidates: ROWS, pending: false, pills: false })
  })

  // And it is not a wait: this rail reports no failure, so a half that is not
  // coming must not leave a skeleton up for the life of the page.
  it('does not wait for an account half that has already answered', () => {
    expect(
      suggestionsRead({
        ...LOADING,
        fetching: false,
        accountHalf: 'unread',
      }).pending,
    ).toBe(false)
  })

  // Signed out there is no account half at all — nothing to wait for, and no
  // pill either: there is nothing to press, and the write behind it would 401.
  it('draws no pill for a viewer who is not signed in', () => {
    expect(
      suggestionsRead({
        ...LOADING,
        cached: ROWS,
        fetching: false,
        accountHalf: 'none',
      }),
    ).toEqual({ candidates: ROWS, pending: false, pills: false })
  })
})

describe('whose payload the rail has', () => {
  const VIEWER = { viewerDid: 'did:plc:me', fetched: false, fetching: true }

  it('is nobody\u2019s when signed out', () => {
    expect(
      accountHalfOf({ ...VIEWER, viewerDid: null, payload: undefined }),
    ).toBe('none')
  })

  it('is in hand when the payload agrees about who is looking', () => {
    expect(accountHalfOf({ ...VIEWER, payload: { signedIn: true } })).toBe(
      'ready',
    )
  })

  it('is outstanding while the read is in flight', () => {
    expect(accountHalfOf({ ...VIEWER, payload: undefined })).toBe('outstanding')
  })

  // The degrade this whole distinction exists for: the viewer half failed, the
  // catalog beside it did not, and the payload says signed-out while the
  // session says otherwise.
  it('is unread when the payload answers for somebody else', () => {
    expect(
      accountHalfOf({
        ...VIEWER,
        payload: { signedIn: false },
        fetched: true,
        fetching: false,
      }),
    ).toBe('unread')
  })

  // An errored read settles with no data at all. Counting that as outstanding
  // leaves the skeleton up for the life of the mount.
  it('is unread when the read failed outright', () => {
    expect(
      accountHalfOf({
        ...VIEWER,
        payload: undefined,
        fetched: true,
        fetching: false,
      }),
    ).toBe('unread')
  })

  it('is outstanding again while a failed read is retried', () => {
    expect(
      accountHalfOf({
        ...VIEWER,
        payload: undefined,
        fetched: true,
        fetching: true,
      }),
    ).toBe('outstanding')
  })
})
