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

  // A public caller choosing the id a 5xx is correlated by is worth more to an
  // attacker than a cross-service trace is to us; the front end reads ours off
  // the response instead.
  it('never takes the id a caller asked for', async () => {
    const response = await app().request('/', {
      headers: { [REQUEST_ID_HEADER]: 'chosen-by-the-caller' },
    })

    expect(await response.text()).not.toBe('chosen-by-the-caller')
    expect(response.headers.get(REQUEST_ID_HEADER)).not.toBe(
      'chosen-by-the-caller',
    )
  })
})
