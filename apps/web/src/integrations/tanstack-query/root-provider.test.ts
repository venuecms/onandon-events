import { ApiError } from '@onandon/events-api-client'
import { describe, expect, it } from 'vitest'
import { getContext } from './root-provider'

function retry(): (failureCount: number, error: Error) => boolean {
  const rule = getContext().queryClient.getDefaultOptions().queries?.retry
  if (typeof rule !== 'function') {
    throw new Error('the query client has no retry rule')
  }
  return rule
}

describe('the default retry rule', () => {
  it('does not retry a rate-limited read', () => {
    expect(
      retry()(0, new ApiError(429, 'rate_limited', 'Too many requests')),
    ).toBe(false)
  })

  it('does not retry any refusal the API stated about this request', () => {
    expect(retry()(0, new ApiError(404, 'not_found', 'Event not found'))).toBe(
      false,
    )
    expect(retry()(0, new ApiError(401, 'unauthorized', 'Sign in'))).toBe(false)
  })

  it('still retries a server failure and a transport error', () => {
    expect(retry()(0, new ApiError(503, 'unavailable', 'try later'))).toBe(true)
    expect(retry()(0, new TypeError('Failed to fetch'))).toBe(true)
  })

  it('gives up after three attempts', () => {
    expect(retry()(2, new TypeError('Failed to fetch'))).toBe(true)
    expect(retry()(3, new TypeError('Failed to fetch'))).toBe(false)
  })
})
