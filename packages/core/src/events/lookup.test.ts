import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestEvent } from '../test/event.ts'
import { ensureFresh } from './jetstream.ts'
import { lookupEvent } from './lookup.ts'
import { loadEventByUris } from './store.ts'

vi.mock('./jetstream.ts', () => ({ ensureFresh: vi.fn(async () => undefined) }))
vi.mock('./store.ts', () => ({ loadEventByUris: vi.fn() }))

const load = vi.mocked(loadEventByUris)

describe('lookupEvent', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('answers a hit from the point read alone', async () => {
    const stored = makeTestEvent('did:plc:a', 'rk')
    load.mockResolvedValueOnce(stored)
    expect(await lookupEvent('did:plc:a', 'rk')).toBe(stored)
    expect(load).toHaveBeenCalledTimes(1)
    expect(ensureFresh).not.toHaveBeenCalled()
  })

  it('answers a miss with a freshness check and a second point read', async () => {
    load.mockResolvedValue(null)
    expect(await lookupEvent('did:plc:a', 'rk')).toBeNull()
    expect(ensureFresh).toHaveBeenCalledTimes(1)
    expect(load).toHaveBeenCalledTimes(2)
    expect(load.mock.calls[1]).toEqual(load.mock.calls[0])
  })

  it('finds an event a cold store filled during the freshness check', async () => {
    const stored = makeTestEvent('did:plc:a', 'rk')
    load.mockResolvedValueOnce(null).mockResolvedValueOnce(stored)
    expect(await lookupEvent('did:plc:a', 'rk')).toBe(stored)
  })
})
