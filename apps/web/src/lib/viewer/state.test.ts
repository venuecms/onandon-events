import { describe, expect, it } from 'vitest'
import {
  NO_CURATION,
  NO_RSVP,
  SIGNED_OUT_VIEWER_STATE,
  UNRESOLVED_CURATION,
  UNRESOLVED_RSVP,
  mergeViewerEventState,
  viewerEventStateDegraded,
  withFollowing,
  withRsvp,
  withSaved,
} from './state'
import type { ViewerEventState } from './types'

const loaded: ViewerEventState = {
  signedIn: true,
  rsvp: { status: 'going', rkey: '3kabc', degraded: false },
  curation: { saved: true, following: false, degraded: false },
}

describe('neutral viewer state', () => {
  it('reports an unknown rsvp record key as absent, not null', () => {
    expect('rkey' in UNRESOLVED_RSVP).toBe(false)
    expect(UNRESOLVED_RSVP.degraded).toBe(true)
    expect(NO_RSVP).toEqual({ status: null, rkey: null, degraded: false })
  })

  it('is signed out with nothing saved or followed', () => {
    expect(SIGNED_OUT_VIEWER_STATE).toEqual({
      signedIn: false,
      rsvp: NO_RSVP,
      curation: NO_CURATION,
    })
    expect(NO_CURATION).toEqual({
      saved: false,
      following: false,
      degraded: false,
    })
  })

  it('tells a failed curation read apart from an empty one', () => {
    expect(UNRESOLVED_CURATION.degraded).toBe(true)
    expect(NO_CURATION.degraded).toBe(false)
    expect(UNRESOLVED_CURATION.saved).toBe(NO_CURATION.saved)
    expect(UNRESOLVED_CURATION.following).toBe(NO_CURATION.following)
  })
})

describe('mergeViewerEventState', () => {
  const degradedBoth: ViewerEventState = {
    signedIn: true,
    rsvp: UNRESOLVED_RSVP,
    curation: UNRESOLVED_CURATION,
  }

  it('keeps an answer the viewer already has over a degraded re-read', () => {
    expect(mergeViewerEventState(loaded, degradedBoth)).toEqual(loaded)
  })

  it('merges the two halves independently', () => {
    expect(
      mergeViewerEventState(loaded, {
        signedIn: true,
        rsvp: UNRESOLVED_RSVP,
        curation: { saved: false, following: true, degraded: false },
      }),
    ).toEqual({
      signedIn: true,
      rsvp: loaded.rsvp,
      curation: { saved: false, following: true, degraded: false },
    })
  })

  it('lets a fresh answer replace anything, degraded or not', () => {
    const fresh: ViewerEventState = {
      signedIn: true,
      rsvp: NO_RSVP,
      curation: NO_CURATION,
    }
    expect(mergeViewerEventState(loaded, fresh)).toEqual(fresh)
    expect(mergeViewerEventState(degradedBoth, fresh)).toEqual(fresh)
  })

  it('takes the degraded read when there was nothing to keep', () => {
    expect(mergeViewerEventState(undefined, degradedBoth)).toEqual(degradedBoth)
    expect(mergeViewerEventState(degradedBoth, degradedBoth)).toEqual(
      degradedBoth,
    )
  })

  it('drops everything when the session identity changed', () => {
    expect(mergeViewerEventState(loaded, SIGNED_OUT_VIEWER_STATE)).toEqual(
      SIGNED_OUT_VIEWER_STATE,
    )
  })
})

describe('viewerEventStateDegraded', () => {
  it('is true when either half failed, and false for no state at all', () => {
    expect(viewerEventStateDegraded(undefined)).toBe(false)
    expect(viewerEventStateDegraded(loaded)).toBe(false)
    expect(viewerEventStateDegraded({ ...loaded, rsvp: UNRESOLVED_RSVP })).toBe(
      true,
    )
    expect(
      viewerEventStateDegraded({ ...loaded, curation: UNRESOLVED_CURATION }),
    ).toBe(true)
  })
})

describe('withRsvp', () => {
  it('replaces the rsvp and leaves curation untouched', () => {
    expect(
      withRsvp(loaded, {
        status: 'interested',
        rkey: '3kdef',
        degraded: false,
      }),
    ).toEqual({
      signedIn: true,
      rsvp: { status: 'interested', rkey: '3kdef', degraded: false },
      curation: { saved: true, following: false, degraded: false },
    })
  })

  it('carries a cleared rsvp through as a known absence', () => {
    const next = withRsvp(loaded, NO_RSVP)
    expect(next?.rsvp).toEqual({ status: null, rkey: null, degraded: false })
  })

  it('drops the patch when no prior state has loaded', () => {
    expect(
      withRsvp(undefined, { status: 'going', rkey: 'x', degraded: false }),
    ).toBeUndefined()
  })

  it('does not mutate the previous state', () => {
    withRsvp(loaded, NO_RSVP)
    expect(loaded.rsvp).toEqual({
      status: 'going',
      rkey: '3kabc',
      degraded: false,
    })
  })
})

describe('withSaved', () => {
  it('flips saved without disturbing following or the rsvp', () => {
    expect(withSaved(loaded, false)).toEqual({
      signedIn: true,
      rsvp: { status: 'going', rkey: '3kabc', degraded: false },
      curation: { saved: false, following: false, degraded: false },
    })
  })

  it('drops the patch when no prior state has loaded', () => {
    expect(withSaved(undefined, true)).toBeUndefined()
  })

  it('does not mutate the previous state', () => {
    withSaved(loaded, false)
    expect(loaded.curation).toEqual({
      saved: true,
      following: false,
      degraded: false,
    })
  })
})

describe('withFollowing', () => {
  it('flips following without disturbing saved or the rsvp', () => {
    expect(withFollowing(loaded, true)).toEqual({
      signedIn: true,
      rsvp: { status: 'going', rkey: '3kabc', degraded: false },
      curation: { saved: true, following: true, degraded: false },
    })
  })

  it('drops the patch when no prior state has loaded', () => {
    expect(withFollowing(undefined, true)).toBeUndefined()
  })

  it('does not mutate the previous state', () => {
    withFollowing(loaded, true)
    expect(loaded.curation).toEqual({
      saved: true,
      following: false,
      degraded: false,
    })
  })
})
