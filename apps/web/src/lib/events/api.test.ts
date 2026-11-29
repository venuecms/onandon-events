import { ApiError } from '@onandon/events-api-client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchEvent } from '#/lib/events/api'

const REF = { did: 'did:plc:venue', rkey: '3kabc' }

const get = vi.fn<() => Promise<unknown>>()

vi.mock('#/lib/api/client', () => ({
  api: () => ({ events: { get } }),
}))

afterEach(() => {
  get.mockReset()
})

describe('fetchEvent', () => {
  it('returns the event the API answered with', async () => {
    const event = { did: REF.did, rkey: REF.rkey, name: 'Drone night' }
    get.mockResolvedValue(event)

    await expect(fetchEvent(REF)).resolves.toBe(event)
  })

  it('reads the API’s own 404 as no such event', async () => {
    get.mockRejectedValue(new ApiError(404, 'not_found', 'No indexed event'))

    await expect(fetchEvent(REF)).resolves.toBeNull()
  })

  it('rethrows a 404 the API did not state', async () => {
    get.mockRejectedValue(
      new ApiError(404, 'http_error', 'The API answered 404'),
    )

    await expect(fetchEvent(REF)).rejects.toThrow(/404/)
  })

  it('rethrows every other refusal', async () => {
    get.mockRejectedValue(new ApiError(502, 'upstream_partial', 'Partial read'))

    await expect(fetchEvent(REF)).rejects.toMatchObject({ status: 502 })
  })
})
