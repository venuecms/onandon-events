import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { REQUEST_ID_HEADER, requestId } from './request-id.ts'
import type { ApiEnv } from '../types.ts'

function app() {
  const instance = new Hono<ApiEnv>().use(requestId)
  instance.get('/', (c) => c.text(c.var.requestId))
  return instance
}

describe('requestId', () => {
  it('mints one and puts it on both the context and the response', async () => {
    const response = await app().request('/')

    expect(await response.text()).toBe(response.headers.get(REQUEST_ID_HEADER))
    expect(response.headers.get(REQUEST_ID_HEADER)).toMatch(/^[\w-]{8,}$/)
  })

  it('gives each request its own', async () => {
    const instance = app()
    const [a, b] = await Promise.all([
      instance.request('/'),
      instance.request('/'),
    ])

    expect(await a.text()).not.toBe(await b.text())
  })

  it('honours an inbound id, so a trace survives the hop from the front end', async () => {
    const response = await app().request('/', {
      headers: { [REQUEST_ID_HEADER]: 'web-abc-123' },
    })

    expect(await response.text()).toBe('web-abc-123')
  })

  // The value reaches a log line and a response header, so a client-chosen one
  // has to be bounded and boring or it is a forgery vector in both.
  it('replaces an inbound id carrying anything but id characters', async () => {
    const response = await app().request('/', {
      headers: { [REQUEST_ID_HEADER]: 'a b\tc' },
    })

    expect(await response.text()).not.toBe('a b\tc')
  })

  it('replaces an inbound id longer than an id', async () => {
    const response = await app().request('/', {
      headers: { [REQUEST_ID_HEADER]: 'x'.repeat(129) },
    })

    expect(await response.text()).not.toContain('xxx'.repeat(40))
  })
})
