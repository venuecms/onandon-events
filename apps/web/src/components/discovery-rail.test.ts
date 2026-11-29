import { describe, expect, it } from 'vitest'
import {
  accountHalfOf,
  pillState,
  suggestionsRead,
} from '#/components/discovery-rail'

const ROWS = { suggestions: ['a'] }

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
    })
  })

  it('shows the rows it has', () => {
    expect(
      suggestionsRead({ ...LOADING, cached: ROWS, fetching: false }),
    ).toEqual({ candidates: ROWS, pending: false })
  })

  // A disabled query still serves its key, which during the wait is the no-region global ranking.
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
    ).toEqual({ candidates: { suggestions: [] }, pending: false })
  })

  it('is not pending off screen, whatever the region says', () => {
    expect(
      suggestionsRead({
        ...LOADING,
        fetching: false,
        enabled: false,
        accountHalf: 'outstanding',
      }),
    ).toEqual({ candidates: undefined, pending: false })
  })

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

  it('still shows the rows when the account half is unread', () => {
    expect(
      suggestionsRead({
        ...LOADING,
        cached: ROWS,
        fetching: false,
        accountHalf: 'unread',
      }),
    ).toEqual({ candidates: ROWS, pending: false })
  })

  it('does not wait for an account half that has already answered', () => {
    expect(
      suggestionsRead({
        ...LOADING,
        fetching: false,
        accountHalf: 'unread',
      }).pending,
    ).toBe(false)
  })

  it('does not wait for a viewer who is not signed in', () => {
    expect(
      suggestionsRead({
        ...LOADING,
        cached: ROWS,
        fetching: false,
        accountHalf: 'none',
      }),
    ).toEqual({ candidates: ROWS, pending: false })
  })
})

describe('whether a row carries a Follow pill', () => {
  const VIEWER = { viewerDid: 'did:plc:me', followsGiven: false } as const

  it('is never for a viewer who is not signed in', () => {
    expect(
      pillState({ viewerDid: null, followsGiven: true, accountHalf: 'ready' }),
    ).toEqual({ pills: false, reserve: false })
  })

  it('is immediate when the page handed its own follow list in', () => {
    expect(
      pillState({ ...VIEWER, followsGiven: true, accountHalf: 'unread' }),
    ).toEqual({ pills: true, reserve: true })
  })

  it('waits for the account half when nothing else carries the follows', () => {
    expect(pillState({ ...VIEWER, accountHalf: 'outstanding' })).toEqual({
      pills: false,
      // Reserved anyway: reserving nothing snaps every name narrower when the rows land.
      reserve: true,
    })
    expect(pillState({ ...VIEWER, accountHalf: 'ready' })).toEqual({
      pills: true,
      reserve: true,
    })
  })

  it('reserves nothing once the only source has failed', () => {
    expect(pillState({ ...VIEWER, accountHalf: 'unread' })).toEqual({
      pills: false,
      reserve: false,
    })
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
