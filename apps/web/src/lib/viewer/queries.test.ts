import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { patchViewerEventState, viewerEventStateQuery } from './queries'
import { NO_CURATION, NO_RSVP, UNRESOLVED_CURATION, withRsvp } from './state'
import type { ViewerEventState, ViewerRsvpSelection } from './types'

const ref = { did: 'did:plc:venue', rkey: '3kxyz' }

const resolved: ViewerEventState = {
  signedIn: true,
  rsvp: NO_RSVP,
  curation: NO_CURATION,
}

const going: ViewerRsvpSelection = {
  status: 'going',
  rkey: '3kgoing',
  degraded: false,
}

// The predicate react-query hands the query it is deciding about. Taken off
// the real option type so this can't drift from the signature it stands in
// for; only `state.data` is read, so a stub of that shape is enough.
type FocusPredicate = Extract<
  ReturnType<typeof viewerEventStateQuery>['refetchOnWindowFocus'],
  (...args: never) => unknown
>

function queryWithData(
  data: ViewerEventState | undefined,
): Parameters<FocusPredicate>[0] {
  return { state: { data } } as Parameters<FocusPredicate>[0]
}

describe('viewerEventStateQuery', () => {
  it('keys the entry by the viewer, so two viewers never share one', () => {
    // The whole reason this state stayed out of the shared cache until now:
    // a key without the viewer would serve one person another's RSVP and
    // bookmarks, and would survive a login/logout in the same tab.
    const a = viewerEventStateQuery('did:plc:alice', ref).queryKey
    const b = viewerEventStateQuery('did:plc:bob', ref).queryKey
    expect(a).not.toEqual(b)
    expect(a).toEqual([
      'viewer-event-state',
      'did:plc:alice',
      'did:plc:venue',
      '3kxyz',
    ])
  })

  it('keys the entry by the event, so two events never share one', () => {
    expect(viewerEventStateQuery('did:plc:alice', ref).queryKey).not.toEqual(
      viewerEventStateQuery('did:plc:alice', { ...ref, rkey: 'other' })
        .queryKey,
    )
    expect(viewerEventStateQuery('did:plc:alice', ref).queryKey).not.toEqual(
      viewerEventStateQuery('did:plc:alice', { ...ref, did: 'did:plc:other' })
        .queryKey,
    )
  })

  it('asks for nothing when the viewer is signed out', () => {
    // A signed-out viewer has no RSVP, no bookmarks and no follows, so the
    // round trip would be pure latency on a page that renders without it.
    expect(viewerEventStateQuery(null, ref).enabled).toBe(false)
    expect(viewerEventStateQuery('did:plc:alice', ref).enabled).toBe(true)
  })

  it('refetches on every mount so the viewer own state reconverges', () => {
    // Opposite trade to eventDetailQuery's 60s: this is mutable state the
    // viewer can change in another client, and the cached value still paints
    // immediately while the refetch runs.
    expect(viewerEventStateQuery('did:plc:alice', ref).staleTime).toBe(0)
  })

  it('only re-reads on window focus when the last read came back degraded', () => {
    // A refocus is not a new visit, and the far side of this read is a
    // session restore (possibly an OAuth refresh under a distributed lock)
    // plus a scan of the viewer's RSVP collection. A degraded entry is the
    // exception: nothing else retries it, and the controls stay inert until
    // something does.
    const { refetchOnWindowFocus } = viewerEventStateQuery('did:plc:alice', ref)
    if (typeof refetchOnWindowFocus !== 'function') {
      throw new Error('expected a per-entry predicate')
    }
    expect(refetchOnWindowFocus(queryWithData(resolved))).toBe(false)
    expect(
      refetchOnWindowFocus(
        queryWithData({ ...resolved, curation: UNRESOLVED_CURATION }),
      ),
    ).toBe(true)
    // A read that failed outright leaves no data at all — the case that
    // renders the "could not load" note with everything disabled, so it is
    // the one that most needs the retry.
    expect(refetchOnWindowFocus(queryWithData(undefined))).toBe(true)
  })
})

describe('patchViewerEventState', () => {
  it('applies the confirmed write to the shared entry', () => {
    const client = new QueryClient()
    const { queryKey } = viewerEventStateQuery('did:plc:alice', ref)
    client.setQueryData(queryKey, resolved)
    patchViewerEventState(client, queryKey, (prev) => withRsvp(prev, going))
    expect(client.getQueryData(queryKey)).toEqual({ ...resolved, rsvp: going })
  })

  it('survives a refetch that was already in flight when the write landed', async () => {
    // The hazard the cancel exists for: the in-flight read answers with the
    // pre-write state, and letting it land would both un-press the button
    // and drop the record key — so the next click would create a *second*
    // RSVP record instead of rewriting the first (VEN-845).
    //
    // Seeded first, through the real `withRsvp`, because that is the only
    // state the controls permit a write from: they stay disabled until a
    // read has landed, and `withRsvp` drops a patch with nothing to patch.
    const client = new QueryClient()
    const { queryKey } = viewerEventStateQuery('did:plc:alice', ref)
    client.setQueryData(queryKey, resolved)
    const inFlight = client.fetchQuery({
      queryKey,
      queryFn: () =>
        new Promise<ViewerEventState>((resolve) =>
          setTimeout(() => resolve(resolved), 20),
        ),
    })
    patchViewerEventState(client, queryKey, (prev) => withRsvp(prev, going))
    await inFlight.catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(client.getQueryData(queryKey)).toEqual({ ...resolved, rsvp: going })
  })
})
