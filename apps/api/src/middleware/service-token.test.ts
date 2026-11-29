import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import {
  CLIENT_ADDRESS_HEADER,
  SERVICE_TOKEN_HEADER,
  serviceTokenMiddleware,
} from './service-token.ts'
import type { ApiEnv } from '../types.ts'

const TOKEN = 'a-service-token'

function app(configured: string | undefined = TOKEN) {
  const instance = new Hono<ApiEnv>()
  instance.use(serviceTokenMiddleware(() => configured))
  instance.get('/thing', (c) =>
    c.json({ clientAddress: c.var.clientAddress ?? null }),
  )
  return instance
}

async function get(
  headers: Record<string, string>,
  configured?: string | undefined,
) {
  const response = await app(configured).request('https://api.example/thing', {
    headers,
  })
  return (await response.json()) as { clientAddress: string | null }
}

// The only thing the check is observable through, and the only thing it is
// for: whose address the limiter will key on. There is deliberately no
// "this was our front end" variable for a route to read.
describe('serviceTokenMiddleware', () => {
  const FORWARDED = { [CLIENT_ADDRESS_HEADER]: '198.51.100.9' }
  const PROXY = { 'x-real-ip': '203.0.113.7' }

  it('believes the forwarded address of a request presenting the token', async () => {
    expect(
      await get({ [SERVICE_TOKEN_HEADER]: TOKEN, ...FORWARDED, ...PROXY }),
    ).toMatchObject({ clientAddress: '198.51.100.9' })
  })

  it('ignores the forwarded address on a wrong token', async () => {
    expect(
      await get({ [SERVICE_TOKEN_HEADER]: 'nope', ...FORWARDED, ...PROXY }),
    ).toMatchObject({ clientAddress: '203.0.113.7' })
  })

  it('ignores the forwarded address when no token is presented', async () => {
    expect(await get({ ...FORWARDED, ...PROXY })).toMatchObject({
      clientAddress: '203.0.113.7',
    })
  })

  // An unset variable must not make every caller trusted, which is what an
  // `expected === presented` comparison on two undefineds would do.
  it('trusts nobody when no token is configured', async () => {
    expect(
      await get(
        { [SERVICE_TOKEN_HEADER]: '', ...FORWARDED, ...PROXY },
        undefined,
      ),
    ).toMatchObject({ clientAddress: '203.0.113.7' })
    expect(await get({ ...FORWARDED, ...PROXY }, undefined)).toMatchObject({
      clientAddress: '203.0.113.7',
    })
  })

  it('reads the address the proxy reports when there is no token', async () => {
    expect(await get(PROXY)).toMatchObject({ clientAddress: '203.0.113.7' })
  })

  // A trusted hop's own address is the front end's egress address, shared by
  // every render the deployment makes. Falling back to it would put all of
  // them in one rate-limit bucket and throttle the whole site, so a trusted
  // hop that forwards nothing is unattributable instead.
  it('never falls back to the service hop’s own address', async () => {
    expect(
      await get({
        [SERVICE_TOKEN_HEADER]: TOKEN,
        'x-real-ip': '203.0.113.7',
      }),
    ).toMatchObject({ clientAddress: null })
  })

  it('holds a forwarded address to the same cap as a reported one', async () => {
    expect(
      await get({
        [SERVICE_TOKEN_HEADER]: TOKEN,
        [CLIENT_ADDRESS_HEADER]: 'x'.repeat(200),
      }),
    ).toMatchObject({ clientAddress: null })
  })

  it('answers no address when nothing reports one', async () => {
    expect(await get({})).toMatchObject({ clientAddress: null })
  })
})
