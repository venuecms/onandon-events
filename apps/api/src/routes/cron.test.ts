import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.ts'
import { PROBLEM_CONTENT_TYPE } from '../errors.ts'
import type { ForceReplayResult } from '@onandon/events-core/events/jetstream'

function report(overrides: Partial<ForceReplayResult> = {}): ForceReplayResult {
  return {
    ok: true,
    ranMs: 12,
    cursorMs: 1_767_000_000_000,
    eventCount: 420,
    collections: ['community.lexicon.calendar.event'],
    ...overrides,
  }
}

function get(
  result: ForceReplayResult = report(),
  headers: Record<string, string> = {},
) {
  const replay = vi.fn(async () => result)
  const app = createApp({ replay })
  return {
    replay,
    response: app.request('/api/cron/replay', { headers }),
  }
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('GET /api/cron/replay', () => {
  it('reports a run that reached every stage', async () => {
    const { response } = get()

    const answer = await response
    expect(answer.status).toBe(200)
    expect(await answer.json()).toMatchObject({ ok: true, eventCount: 420 })
  })

  it('is never cached: the next tick must run the pipeline again', async () => {
    expect((await get().response).headers.get('cache-control')).toBe('no-store')
  })

  // Two schedules overlapping is the ordinary case, not a failure: a run that
  // found the lease held stood down rather than ingesting a second time.
  it('reports a held lease as an ok run that did no ingest', async () => {
    const { response } = get(report({ skipped: 'lease-held' }))

    const answer = await response
    expect(answer.status).toBe(200)
    expect(await answer.json()).toMatchObject({
      ok: true,
      skipped: 'lease-held',
    })
  })

  it('runs the pipeline once per request, never twice', async () => {
    const { replay, response } = get()

    await response

    expect(replay).toHaveBeenCalledTimes(1)
  })

  // The function log is the only signal that ingest is broken, and it reads
  // the invocation's status. The pg_cron job cannot be that signal: pg_net
  // queues the request and the schedule succeeds without waiting.
  it('fails the invocation when a stage failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { response } = get(
      report({ ok: false, failed: { replay: 'websocket closed' } }),
    )

    const answer = await response
    expect(answer.status).toBe(500)
    expect(answer.headers.get('content-type')).toContain(PROBLEM_CONTENT_TYPE)
  })

  // apps/web returned the whole report on a 500, which on a store failure is
  // a pg error naming the host and the role — and this route answers
  // unauthenticated whenever CRON_SECRET is unset. The operator reads the
  // report in the function's own log instead.
  it('keeps the report out of the response and writes it to the log', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failed = {
      store: 'password authentication failed for user "onandon"',
    }
    const { response } = get(report({ ok: false, failed }))

    const body = JSON.stringify(await (await response).json())

    expect(body).toContain('ingest_failed')
    expect(body).not.toContain('password')
    expect(body).not.toContain('store')
    expect(consoleError).toHaveBeenCalledWith(
      '[cron/replay] ingest failed',
      expect.objectContaining({ ok: false, failed }),
    )
  })

  it('still fails the invocation when no stage named itself', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})

    expect((await get(report({ ok: false })).response).status).toBe(500)
  })

  it('accepts the configured cron bearer token', async () => {
    vi.stubEnv('CRON_SECRET', 'sssh')

    const { response } = get(report(), { authorization: 'Bearer sssh' })

    expect((await response).status).toBe(200)
  })

  it('does not run the pipeline for a caller with the wrong token', async () => {
    vi.stubEnv('CRON_SECRET', 'sssh')
    const { replay, response } = get(report(), {
      authorization: 'Bearer nope',
    })

    expect((await response).status).toBe(401)
    expect(replay).not.toHaveBeenCalled()
  })

  // CSRF applies to unsafe methods carrying the session cookie. This is a
  // bearer-authenticated GET that never reads the cookie, so it needs no
  // exemption — and must not acquire one.
  it('is not something a browser can be made to trigger with a cookie', async () => {
    const response = await createApp({ replay: async () => report() }).request(
      '/api/cron/replay',
      { method: 'POST' },
    )

    expect(response.status).toBe(404)
  })
})
