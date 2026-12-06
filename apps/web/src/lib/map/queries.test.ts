import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchFollowedMapEvents, fetchMapEvents } from './api'
import { mapEventsQuery } from './queries'
import { mapScopeDid } from './scope'
import type { MapEventsPayload } from './points'

const payload = { scope: 'all', pins: [] } as unknown as MapEventsPayload

vi.mock('./api', () => ({
  fetchMapEvents: vi.fn(() => Promise.resolve(payload)),
  fetchFollowedMapEvents: vi.fn(() => Promise.resolve(payload)),
}))

const VIEWER = 'did:plc:alice'
const filters = { q: 'drone' }

async function run(viewerDid: string | null): Promise<void> {
  const { queryFn } = mapEventsQuery(viewerDid, filters)
  if (typeof queryFn !== 'function') throw new Error('expected a queryFn')
  await queryFn({ signal: new AbortController().signal } as never)
}

beforeEach(() => {
  vi.mocked(fetchMapEvents).mockClear()
  vi.mocked(fetchFollowedMapEvents).mockClear()
})

describe('mapEventsQuery', () => {
  it('reads the public endpoint for no viewer', async () => {
    await run(null)
    expect(fetchMapEvents).toHaveBeenCalledWith(filters, expect.anything())
    expect(fetchFollowedMapEvents).not.toHaveBeenCalled()
  })

  it('reads the followed endpoint for a viewer', async () => {
    await run(VIEWER)
    expect(fetchFollowedMapEvents).toHaveBeenCalledWith(
      filters,
      expect.anything(),
    )
    expect(fetchMapEvents).not.toHaveBeenCalled()
  })

  // Which is what makes the default map an edge-cacheable read rather than a
  // session one, and lets a signed-in viewer share the signed-out entry.
  it('gives the default map the signed-out entry, pins and all', async () => {
    const unflagged = mapScopeDid({}, VIEWER)
    expect(mapEventsQuery(unflagged, filters).queryKey).toEqual(
      mapEventsQuery(null, filters).queryKey,
    )
    await run(unflagged)
    expect(fetchMapEvents).toHaveBeenCalledOnce()
  })

  it('keys the followed entry by viewer, so a logout cannot serve it', () => {
    expect(mapEventsQuery(VIEWER, filters).queryKey).not.toEqual(
      mapEventsQuery('did:plc:bob', filters).queryKey,
    )
  })
})
