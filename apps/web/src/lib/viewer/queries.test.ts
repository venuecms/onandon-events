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
    expect(viewerEventStateQuery(null, ref).enabled).toBe(false)
    expect(viewerEventStateQuery('did:plc:alice', ref).enabled).toBe(true)
  })

  it('refetches on every mount so the viewer own state reconverges', () => {
    expect(viewerEventStateQuery('did:plc:alice', ref).staleTime).toBe(0)
  })

  it('only re-reads on window focus when the last read came back degraded', () => {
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
    // Seeded through the real `withRsvp`: it drops a patch with nothing to patch.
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
