import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { errorHandler } from '../errors.ts'
import { csrfProtection } from './csrf.ts'
import type { ApiEnv } from '../types.ts'

const WEB = 'https://web.example'
const SESSION = 'atoll_sid=abc'

function app(allowed: Array<string> = [WEB]) {
  const instance = new Hono<ApiEnv>()
  instance.onError(errorHandler)
  instance.use(csrfProtection(() => allowed))
  instance.get('/thing', (c) => c.text('read'))
  instance.post('/thing', (c) => c.text('wrote'))
  return instance
}

function post(headers: Record<string, string>) {
  return app().request('https://api.example/thing', { method: 'POST', headers })
}

describe('csrfProtection', () => {
  it('lets a read through whatever it claims to be', async () => {
    const response = await app().request('https://api.example/thing', {
      headers: { cookie: SESSION, origin: 'https://evil.example' },
    })

    expect(response.status).toBe(200)
  })

  // The front end will be on another origin calling with credentials, so
  // same-origin — what apps/web's middleware demanded — is the wrong test.
  it('lets an allowlisted cross-origin mutation through', async () => {
    const response = await post({
      cookie: SESSION,
      origin: WEB,
      'sec-fetch-site': 'cross-site',
    })

    expect(response.status).toBe(200)
  })

  it('rejects a mutation from an origin the allowlist does not name', async () => {
    const response = await post({
      cookie: SESSION,
      origin: 'https://evil.example',
    })

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'forbidden' })
  })

  // The attack the check exists for: a form post from a page that cannot read
  // the response, so it never sets Origin by choice but the browser does.
  it('fails closed when a cookie-bearing mutation names no origin at all', async () => {
    expect((await post({ cookie: SESSION })).status).toBe(403)
  })

  it('accepts a same-origin mutation that names no origin', async () => {
    const response = await post({
      cookie: SESSION,
      'sec-fetch-site': 'same-origin',
    })

    expect(response.status).toBe(200)
  })

  it('falls back to the referer when nothing else is present', async () => {
    const response = await post({ cookie: SESSION, referer: `${WEB}/events/1` })

    expect(response.status).toBe(200)
  })

  it('rejects a referer from an origin the allowlist does not name', async () => {
    expect(
      (await post({ cookie: SESSION, referer: 'https://evil.example/x' }))
        .status,
    ).toBe(403)
  })

  it('trusts the api origin itself, for a request made against it directly', async () => {
    const response = await post({
      cookie: SESSION,
      origin: 'https://api.example',
    })

    expect(response.status).toBe(200)
  })

  // Behind a proxy that terminates TLS the request reaching the process is
  // plain http; trusting its own scheme would reject every same-origin
  // mutation the browser labels https.
  it('reads its own origin through x-forwarded-proto', async () => {
    const response = await app([]).request('http://api.example/thing', {
      method: 'POST',
      headers: {
        cookie: SESSION,
        origin: 'https://api.example',
        'x-forwarded-proto': 'https',
      },
    })

    expect(response.status).toBe(200)
  })

  // No cookie means no ambient authority to borrow. `/api/cron/replay`
  // (bearer) and anything a third party calls land here, which is why neither
  // needs an exemption list.
  it('leaves a mutation carrying no session cookie alone', async () => {
    expect((await post({})).status).toBe(200)
    expect(
      (await post({ cookie: 'other=1', origin: 'https://evil.example' }))
        .status,
    ).toBe(200)
  })

  it('never trusts an opaque origin', async () => {
    expect((await post({ cookie: SESSION, origin: 'null' })).status).toBe(403)
    expect(
      (
        await app(['null']).request('https://api.example/thing', {
          method: 'POST',
          headers: { cookie: SESSION, origin: 'null' },
        })
      ).status,
    ).toBe(403)
  })
})
