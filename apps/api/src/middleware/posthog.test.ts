import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import { posthogCapture } from './posthog.ts'
import type { ApiEnv } from '../types.ts'

function client() {
  return { captureException: vi.fn(), flush: vi.fn(async () => undefined) }
}

function app(posthog: ReturnType<typeof client> | null) {
  const instance = new Hono<ApiEnv>().use(posthogCapture(() => posthog))
  instance.onError((_, c) => c.text('error', 500))
  instance.get('/ok', (c) => c.text('ok'))
  instance.get('/boom', () => {
    throw new Error('handler failed')
  })
  return instance
}

describe('posthogCapture', () => {
  it('reports an exception and lets the error handler still answer it', async () => {
    const posthog = client()

    const response = await app(posthog).request('/boom')

    expect(response.status).toBe(500)
    expect(posthog.captureException).toHaveBeenCalledWith(expect.any(Error))
  })

  // A serverless instance is frozen the moment the response is written, so a
  // buffered event never leaves.
  it('flushes before the response goes out', async () => {
    const posthog = client()

    await app(posthog).request('/boom')

    expect(posthog.flush).toHaveBeenCalled()
  })

  it('reports nothing for a request that succeeded', async () => {
    const posthog = client()

    await app(posthog).request('/ok')

    expect(posthog.captureException).not.toHaveBeenCalled()
  })

  it('still answers when PostHog is not configured', async () => {
    expect((await app(null).request('/boom')).status).toBe(500)
  })

  // The other half: with no error handler the throw does unwind through here,
  // and must still be reported before hono's own 500.
  it('reports an exception in an app that has no error handler', async () => {
    const posthog = client()
    const bare = new Hono<ApiEnv>().use(posthogCapture(() => posthog))
    bare.get('/boom', () => {
      throw new Error('handler failed')
    })

    expect((await bare.request('/boom')).status).toBe(500)
    expect(posthog.captureException).toHaveBeenCalledTimes(1)
  })

  it('reports an exception once, not once per path that could see it', async () => {
    const posthog = client()

    await app(posthog).request('/boom')

    expect(posthog.captureException).toHaveBeenCalledTimes(1)
  })

  it('does not swallow the error when the flush itself fails', async () => {
    const posthog = client()
    posthog.flush.mockRejectedValue(new Error('posthog down'))

    const response = await app(posthog).request('/boom')

    expect(response.status).toBe(500)
  })
})
