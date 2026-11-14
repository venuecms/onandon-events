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
    // `null` would assert "the scan ran and found nothing", which makes the
    // next submit write directly instead of rescanning — and duplicate an
    // RSVP that was there all along (VEN-845). A scan that *did* run says
    // null outright.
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
    // Same flags, opposite meaning: "nothing saved" is actionable, "we
    // could not find out" is not — and a Save button offered on the second
    // would re-save an already-saved event and report success.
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
    // One flaky refetch must not re-label a saved event "Save" or un-press
    // a confirmed RSVP — a degraded half carries no information at all.
    expect(mergeViewerEventState(loaded, degradedBoth)).toEqual(loaded)
  })

  it('merges the two halves independently', () => {
    // They fail independently on the server, so a failed RSVP scan must not
    // discard the bookmark read that succeeded beside it.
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
    // The grant died mid-session: state read as a signed-in viewer says
    // nothing about the signed-out one, and keeping it would leave their
    // RSVP and bookmarks on screen.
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
    // The controls stay disabled until the fetch lands, so there is nothing
    // to patch here; inventing a state would assert saved/following flags
    // this write never confirmed.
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
