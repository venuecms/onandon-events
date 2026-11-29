import { ApiError } from '@onandon/events-api-client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchEvent } from '#/lib/events/api'

// The two places an HTTP answer is not the answer a component wants. Both turn
// a refusal into a value, which is also how a refusal that means something else
// gets read as one: a 404 the service never saw says the event is gone.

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

  // The index has no row at that ref, and the page renders its not-found
  // state from the null.
  it('reads the API’s own 404 as no such event', async () => {
    get.mockRejectedValue(new ApiError(404, 'not_found', 'No indexed event'))

    await expect(fetchEvent(REF)).resolves.toBeNull()
  })

  // A 404 from in front of the service: a missing `/v1` rewrite, an edge rule,
  // a proxy's own error page. The request never arrived, so the one thing it
  // cannot mean is that the event is gone — and reported that way, one broken
  // route reads as every event having been deleted.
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
