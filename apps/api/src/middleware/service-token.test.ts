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
    c.json({
      serviceHop: c.var.serviceHop,
      clientAddress: c.var.clientAddress ?? null,
    }),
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
  return (await response.json()) as {
    serviceHop: boolean
    clientAddress: string | null
  }
}

describe('serviceTokenMiddleware', () => {
  it('marks a request presenting the token as the service hop', async () => {
    expect(await get({ [SERVICE_TOKEN_HEADER]: TOKEN })).toMatchObject({
      serviceHop: true,
    })
  })

  it('does not mark a request presenting the wrong token', async () => {
    expect(await get({ [SERVICE_TOKEN_HEADER]: 'nope' })).toMatchObject({
      serviceHop: false,
    })
  })

  it('does not mark a request presenting no token at all', async () => {
    expect(await get({})).toMatchObject({ serviceHop: false })
  })

  // An unset variable must not make every caller the service hop, which is
  // what an `expected === presented` comparison on two undefineds would do.
  it('trusts nobody when no token is configured', async () => {
    expect(await get({ [SERVICE_TOKEN_HEADER]: '' }, undefined)).toMatchObject({
      serviceHop: false,
    })
    expect(await get({}, undefined)).toMatchObject({ serviceHop: false })
  })

  it('reads the address the proxy reports when there is no token', async () => {
    expect(await get({ 'x-real-ip': '203.0.113.7' })).toMatchObject({
      clientAddress: '203.0.113.7',
      serviceHop: false,
    })
  })

  // The whole point of the token: a render arrives from the front end's own
  // server, so the address the proxy reports is that server's, and only a
  // token-bearing caller may say whose request it is really answering.
  it('takes the forwarded address from the service hop', async () => {
    expect(
      await get({
        [SERVICE_TOKEN_HEADER]: TOKEN,
        [CLIENT_ADDRESS_HEADER]: '198.51.100.9',
        'x-real-ip': '203.0.113.7',
      }),
    ).toMatchObject({ clientAddress: '198.51.100.9' })
  })

  it('ignores a forwarded address from a caller with no valid token', async () => {
    expect(
      await get({
        [CLIENT_ADDRESS_HEADER]: '198.51.100.9',
        'x-real-ip': '203.0.113.7',
      }),
    ).toMatchObject({ clientAddress: '203.0.113.7' })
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
    ).toMatchObject({ clientAddress: null, serviceHop: true })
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
