import { afterEach, describe, expect, it, vi } from 'vitest'
import { dropHandler, parityHandler } from './ops'
import type { DropOutcome, DropPlan } from './drop'
import type { Gap, ParityReport } from './parity'

// The HTTP face of the stage-5 cutover (VEN-972): these pin the guard and
// response contract of /api/store/parity and /api/store/drop — who may call,
// what confirms a deletion, which verdict maps to which status — with the
// store runners injected, since the gate and the deletion themselves are
// already pinned by parity.test.ts and drop.test.ts against real stores.

afterEach(() => {
  vi.restoreAllMocks()
})

const gap = (): Gap => ({ count: 0, sample: [] })

function fakeReport(safeToCutOver: boolean): ParityReport {
  return {
    nowMs: 0,
    cutoffMs: 0,
    generation: 2,
    events: {
      redisKeys: 3,
      redisIndexed: 3,
      pgRows: 3,
      matched: 3,
      missing: gap(),
      behindHorizon: gap(),
      clockDivergence: gap(),
      unparseable: gap(),
      pgOnly: gap(),
    },
    extras: {
      redisKeys: 0,
      legacyUriKeys: 0,
      pgRows: 0,
      matched: 0,
      missing: gap(),
      orphanNoPgEvent: gap(),
      pgOnly: gap(),
    },
    presence: {
      redisFields: 0,
      pgRows: 0,
      redisOnly: gap(),
      pgOnly: gap(),
    },
    repos: { redisKnown: 1, pgRows: 1, pgStamped: 1 },
    residual: {},
    safeToCutOver,
  }
}

const plan: DropPlan = {
  events: 3,
  extras: 1,
  orderMembers: 3,
  presenceFields: 1,
}

const get = (url: string, headers?: Record<string, string>) =>
  new Request(url, { headers })

const post = (url: string, headers?: Record<string, string>) =>
  new Request(url, { method: 'POST', headers })

describe('parityHandler', () => {
  const safeParity = {
    parity: async () => fakeReport(true),
  }

  it('refuses to serve when no token is configured — fresh deploys fail closed', async () => {
    const parity = vi.fn(async () => fakeReport(true))
    const handler = parityHandler({ parity, token: () => undefined })
    const res = await handler(get('https://x/api/store/parity'))
    expect(res.status).toBe(503)
    expect(parity).not.toHaveBeenCalled()
  })

  it('treats an empty configured token as absent', async () => {
    const handler = parityHandler({ ...safeParity, token: () => '' })
    const res = await handler(get('https://x/api/store/parity?token='))
    expect(res.status).toBe(503)
  })

  it('accepts the token as a Bearer header or a query param, nothing else', async () => {
    const handler = parityHandler({ ...safeParity, token: () => 's3cret' })
    const status = async (url: string, headers?: Record<string, string>) =>
      (await handler(get(url, headers))).status

    expect(await status('https://x/api/store/parity')).toBe(401)
    expect(
      await status('https://x/api/store/parity', {
        authorization: 'Bearer wrong',
      }),
    ).toBe(401)
    expect(await status('https://x/api/store/parity?token=nope')).toBe(401)
    expect(
      await status('https://x/api/store/parity', {
        authorization: 'Bearer s3cret',
      }),
    ).toBe(200)
    // RFC 7235: the auth scheme is case-insensitive (iOS Shortcuts lowercases).
    expect(
      await status('https://x/api/store/parity', {
        authorization: 'bearer s3cret',
      }),
    ).toBe(200)
    expect(await status('https://x/api/store/parity?token=s3cret')).toBe(200)
  })

  it('serves the full report, 200 when SAFE, never cacheable', async () => {
    const handler = parityHandler({ ...safeParity, token: () => 's3cret' })
    const res = await handler(get('https://x/api/store/parity?token=s3cret'))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = (await res.json()) as ParityReport
    expect(body.safeToCutOver).toBe(true)
    expect(body.events.redisKeys).toBe(3)
  })

  it('answers 409 with the full report when the gate blocks', async () => {
    const handler = parityHandler({
      parity: async () => fakeReport(false),
      token: () => 's3cret',
    })
    const res = await handler(get('https://x/api/store/parity?token=s3cret'))
    expect(res.status).toBe(409)
    const body = (await res.json()) as ParityReport
    expect(body.safeToCutOver).toBe(false)
  })

  it('maps a store failure to an opaque 500', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const handler = parityHandler({
      parity: async () => {
        throw new Error('ECONNREFUSED redis://internal-host:6379')
      },
      token: () => 's3cret',
    })
    const res = await handler(get('https://x/api/store/parity?token=s3cret'))
    expect(res.status).toBe(500)
    const body = (await res.json()) as { error: string }
    expect(body.error).not.toContain('internal-host')
    expect(spy).toHaveBeenCalled()
  })
})

describe('dropHandler', () => {
  const dryRun: DropOutcome = {
    kind: 'dry-run',
    report: fakeReport(true),
    plan,
  }

  it('refuses outright when no token is configured', async () => {
    const drop = vi.fn(async () => dryRun)
    const handler = dropHandler({ drop, token: () => undefined })
    const res = await handler(post('https://x/api/store/drop?confirm=drop'))
    expect(res.status).toBe(503)
    expect(drop).not.toHaveBeenCalled()
  })

  it('accepts the token only as a Bearer header — a deletion credential never rides the URL', async () => {
    const drop = vi.fn(async () => dryRun)
    const handler = dropHandler({ drop, token: () => 's3cret' })
    expect((await handler(get('https://x/api/store/drop'))).status).toBe(401)
    expect(
      (await handler(get('https://x/api/store/drop?token=s3cret'))).status,
    ).toBe(401)
    expect(drop).not.toHaveBeenCalled()
    expect(
      (
        await handler(
          get('https://x/api/store/drop', { authorization: 'Bearer s3cret' }),
        )
      ).status,
    ).toBe(200)
  })

  it('GET always dry-runs; a confirmed GET is rejected so prefetch/unfurl can never delete', async () => {
    const drop = vi.fn(async () => dryRun)
    const handler = dropHandler({ drop, token: () => 's3cret' })
    const auth = { authorization: 'Bearer s3cret' }

    const dry = await handler(get('https://x/api/store/drop', auth))
    expect(dry.status).toBe(200)
    expect(dry.headers.get('cache-control')).toBe('no-store')
    expect(((await dry.json()) as DropOutcome).kind).toBe('dry-run')
    expect(drop).toHaveBeenLastCalledWith(expect.any(Number), {
      confirm: false,
      force: false,
    })

    const confirmedGet = await handler(
      get('https://x/api/store/drop?confirm=drop', auth),
    )
    expect(confirmedGet.status).toBe(405)
    expect(drop).toHaveBeenCalledOnce()
  })

  it('force=unsafe rides through to the drop, exactly spelled, on GET and POST alike', async () => {
    const drop = vi.fn(async () => dryRun)
    const handler = dropHandler({ drop, token: () => 's3cret' })
    const auth = { authorization: 'Bearer s3cret' }

    await handler(get('https://x/api/store/drop?force=unsafe', auth))
    expect(drop).toHaveBeenLastCalledWith(expect.any(Number), {
      confirm: false,
      force: true,
    })

    // A guessed spelling must not waive the gate.
    await handler(post('https://x/api/store/drop?confirm=drop&force=1', auth))
    expect(drop).toHaveBeenLastCalledWith(expect.any(Number), {
      confirm: true,
      force: false,
    })

    await handler(
      post('https://x/api/store/drop?confirm=drop&force=unsafe', auth),
    )
    expect(drop).toHaveBeenLastCalledWith(expect.any(Number), {
      confirm: true,
      force: true,
    })
  })

  it('a forced dry-run against an unsafe gate answers 409 with the plan in the body', async () => {
    const handler = dropHandler({
      drop: async () => ({
        kind: 'dry-run',
        report: fakeReport(false),
        plan,
      }),
      token: () => 's3cret',
    })
    const res = await handler(
      get('https://x/api/store/drop?force=unsafe', {
        authorization: 'Bearer s3cret',
      }),
    )
    expect(res.status).toBe(409)
    const body = (await res.json()) as DropOutcome
    expect(body.kind).toBe('dry-run')
    if (body.kind !== 'dry-run') return
    expect(body.plan.events).toBe(3)
  })

  it('a forced drop answers 200 and its log records what was abandoned', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const handler = dropHandler({
      drop: async () => ({
        kind: 'dropped',
        report: fakeReport(false),
        plan,
        deleted: { keys: 4, orderMembers: 3, presenceFields: 1 },
      }),
      token: () => 's3cret',
    })
    const res = await handler(
      post('https://x/api/store/drop?confirm=drop&force=unsafe', {
        authorization: 'Bearer s3cret',
      }),
    )
    expect(res.status).toBe(200)
    expect(logSpy).toHaveBeenCalledWith(
      '[store/drop] dropped event keyspace',
      expect.objectContaining({
        forced: true,
        abandoned: expect.objectContaining({ events: 0 }),
      }),
    )
  })

  it('executes only on POST with confirm=drop spelled out', async () => {
    const drop = vi.fn(
      async (_nowMs: number, opts: { confirm: boolean; force: boolean }) =>
        opts.confirm
          ? ({
              kind: 'dropped',
              report: fakeReport(true),
              plan,
              deleted: { keys: 4, orderMembers: 3, presenceFields: 1 },
            } satisfies DropOutcome)
          : dryRun,
    )
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const handler = dropHandler({ drop, token: () => 's3cret' })
    const auth = { authorization: 'Bearer s3cret' }

    const unconfirmed = await handler(post('https://x/api/store/drop', auth))
    expect(((await unconfirmed.json()) as DropOutcome).kind).toBe('dry-run')
    expect(drop).toHaveBeenLastCalledWith(expect.any(Number), {
      confirm: false,
      force: false,
    })

    const typo = await handler(
      post('https://x/api/store/drop?confirm=yes', auth),
    )
    expect(((await typo.json()) as DropOutcome).kind).toBe('dry-run')
    expect(drop).toHaveBeenLastCalledWith(expect.any(Number), {
      confirm: false,
      force: false,
    })

    const real = await handler(
      post('https://x/api/store/drop?confirm=drop', auth),
    )
    expect(real.status).toBe(200)
    expect(((await real.json()) as DropOutcome).kind).toBe('dropped')
    expect(drop).toHaveBeenLastCalledWith(expect.any(Number), {
      confirm: true,
      force: false,
    })
    // The deletion leaves a success-side record; the response body may
    // never be read.
    expect(logSpy).toHaveBeenCalled()
  })

  it('maps a refused verdict to 409 with the report attached', async () => {
    const handler = dropHandler({
      drop: async () => ({ kind: 'refused', report: fakeReport(false) }),
      token: () => 's3cret',
    })
    const res = await handler(
      post('https://x/api/store/drop?confirm=drop', {
        authorization: 'Bearer s3cret',
      }),
    )
    expect(res.status).toBe(409)
    const body = (await res.json()) as DropOutcome
    expect(body.kind).toBe('refused')
    expect(body.report.safeToCutOver).toBe(false)
  })

  it('maps a store failure to an opaque 500', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const handler = dropHandler({
      drop: async () => {
        throw new Error('connect ETIMEDOUT 10.0.0.5:5432')
      },
      token: () => 's3cret',
    })
    const res = await handler(
      get('https://x/api/store/drop', { authorization: 'Bearer s3cret' }),
    )
    expect(res.status).toBe(500)
    const body = (await res.json()) as { error: string }
    expect(body.error).not.toContain('10.0.0.5')
    expect(spy).toHaveBeenCalled()
  })
})
