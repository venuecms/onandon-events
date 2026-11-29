import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.ts'
import type {
  CallbackResult,
  completeOAuthCallback,
} from '@onandon/events-core/auth/callback'
import type { SessionReaders } from '../middleware/session.ts'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

function callbackApp(result: CallbackResult) {
  const complete = vi.fn<typeof completeOAuthCallback>(async () => result)
  return { complete, app: createApp({ oauthCallback: complete }) }
}

describe('GET /oauth/client-metadata.json', () => {
  it('serves the document a PDS fetches during every login', async () => {
    vi.stubEnv('APP_URL', 'https://onandon.example')

    const response = await createApp().request('/oauth/client-metadata.json')

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      client_id: 'https://onandon.example/oauth/client-metadata.json',
      redirect_uris: ['https://onandon.example/oauth/callback'],
    })
  })

  it('takes its origin from configuration, not from the host it was asked on', async () => {
    vi.stubEnv('APP_URL', 'https://staging.onandon.example')

    const body = await (
      await createApp().request(
        'https://api.onandon.example/oauth/client-metadata.json',
      )
    ).json()

    expect(body).toMatchObject({
      client_id: 'https://staging.onandon.example/oauth/client-metadata.json',
    })
  })

  it('serves the front end as the client when OAUTH_CLIENT_ORIGIN says so', async () => {
    vi.stubEnv('APP_URL', 'https://api.onandon.example')
    vi.stubEnv('OAUTH_CLIENT_ORIGIN', 'https://onandon.example')

    const body = await (
      await createApp().request('/oauth/client-metadata.json')
    ).json()

    expect(body).toMatchObject({
      client_id: 'https://onandon.example/oauth/client-metadata.json',
      redirect_uris: ['https://onandon.example/oauth/callback'],
    })
  })

  it('falls back to the loopback client with no https origin configured', async () => {
    const body = (await (
      await createApp({ oauthClientOrigin: () => undefined }).request(
        '/oauth/client-metadata.json',
      )
    ).json()) as { client_id: string }

    expect(body.client_id.startsWith('http://localhost')).toBe(true)
  })

  it('never touches the session store: it is pure config', async () => {
    const readSession = vi.fn<SessionReaders['readSession']>(async () => ({
      value: null,
    }))
    const readAppSessionUser = vi.fn<SessionReaders['readAppSessionUser']>(
      async () => null,
    )

    await createApp({
      oauthClientOrigin: () => 'https://onandon.example',
      session: { readSession, readAppSessionUser },
    }).request('/oauth/client-metadata.json')

    expect(readSession).not.toHaveBeenCalled()
    expect(readAppSessionUser).not.toHaveBeenCalled()
  })
})

describe('GET /oauth/callback', () => {
  it('redirects to the destination sign-in started from, with the session cookie', async () => {
    const { app } = callbackApp({
      location: '/saved',
      setCookie: 'atoll_sid=abc; Path=/; HttpOnly; SameSite=Lax',
    })

    const response = await app.request(
      'http://web.example/oauth/callback?code=xyz&state=s',
    )

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('http://web.example/saved')
    expect(response.headers.get('set-cookie')).toContain('atoll_sid=abc')
  })

  it('sends the browser to the front end, not back to this service', async () => {
    vi.stubEnv('WEB_ORIGINS', 'https://onandon.example')
    const { app } = callbackApp({ location: '/saved' })

    const response = await app.request(
      'https://api.onandon.example/oauth/callback?code=xyz',
    )

    expect(response.headers.get('location')).toBe(
      'https://onandon.example/saved',
    )
  })

  it('keeps the query a returnTo carried', async () => {
    vi.stubEnv('WEB_ORIGINS', 'https://onandon.example')
    const { app } = callbackApp({
      location: '/login?error=oauth&returnTo=%2Fx',
    })

    const response = await app.request(
      'https://api.onandon.example/oauth/callback',
    )

    expect(response.headers.get('location')).toBe(
      'https://onandon.example/login?error=oauth&returnTo=%2Fx',
    )
  })

  it('hands core the request, which is where the code and state are', async () => {
    const { complete, app } = callbackApp({ location: '/' })

    await app.request('/oauth/callback?code=xyz&state=s')

    expect(new URL(complete.mock.calls[0][0].url).search).toBe(
      '?code=xyz&state=s',
    )
  })

  it('sets no cookie on the failure path, and still sends the browser onward', async () => {
    const { app } = callbackApp({ location: '/login?error=oauth' })

    const response = await app.request(
      'http://web.example/oauth/callback?error=access_denied',
    )

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(
      'http://web.example/login?error=oauth',
    )
    expect(response.headers.get('set-cookie')).toBeNull()
  })

  it('answers with no body, which is all a 302 owes the browser', async () => {
    const { app } = callbackApp({ location: '/' })

    expect(await (await app.request('/oauth/callback')).text()).toBe('')
  })

  it('is reachable with no Origin, which is what a PDS redirect looks like', async () => {
    const { app } = callbackApp({ location: '/' })

    const response = await app.request('/oauth/callback?code=xyz', {
      headers: { referer: 'https://bsky.social/' },
    })

    expect(response.status).toBe(302)
  })
})
