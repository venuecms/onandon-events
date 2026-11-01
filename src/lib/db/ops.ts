import '@tanstack/react-start/server-only'
import { bearerAuthorized, tokenEquals } from '#/lib/http/bearer-auth'
import { dropEventKeyspace } from './drop'
import { verifyStoreParity } from './parity'
import { withOneShotStoreClients } from './store-clients'
import type { DropOutcome } from './drop'
import type { ParityReport } from './parity'

// The HTTP face of the VEN-972 stage-5 cutover: /api/store/parity and
// /api/store/drop wrap the same gate and deletion as `pnpm store:verify` /
// `pnpm store:drop`, but run where REDIS_URL and DATABASE_URL actually exist.
// Every secret-bearing env var on this project is sensitive-flagged in
// Vercel — `vercel env pull` returns empty strings — so the operator scripts
// cannot run anywhere but inside a deployment. Running here also closes the
// scripts' horizon trap: EVENT_MAX_AGE_DAYS is production's by construction,
// never a mismatched local value producing a false SAFE.
//
// Guard model: both routes refuse to serve without STORE_OPS_TOKEN (503) —
// fail closed, because the fresh-deploy state is "var not set yet" and the
// report samples real event URIs and DIDs while every run pays a full
// double-store sweep. Unlike CRON_SECRET there is no platform contract
// making an unset token mean "nobody calls this". The read-only parity
// report accepts the token as a Bearer header or a ?token= query param
// (phone-tappable; it authorizes nothing destructive). The drop accepts the
// header only — a query-string credential for a deletion would persist in
// request logs and browser history beyond rotation's reach — and executes
// only on POST, so link unfurlers, crawlers, and address-bar prefetch (all
// GET) can never trigger it. Even a confirmed POST still re-verifies through
// the embedded gate before deleting.

type AuthDeps = {
  // Read per-request, not at module load, so a token set in the dashboard
  // applies on the next invocation without a redeploy.
  token: () => string | undefined
}

export type ParityHandlerDeps = AuthDeps & {
  parity: (nowMs: number) => Promise<ParityReport>
}

export type DropHandlerDeps = AuthDeps & {
  drop: (nowMs: number, confirm: boolean) => Promise<DropOutcome>
}

// Verdicts must never be cached: a replayed 200 SAFE from a browser or proxy
// cache would be confirmed against a store that has since diverged.
function json(body: unknown, status: number): Response {
  return Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store' },
  })
}

function queryTokenAuthorized(request: Request, token: string): boolean {
  const presented = new URL(request.url).searchParams.get('token')
  return presented !== null && tokenEquals(presented, token)
}

const tokenUnset = () =>
  json(
    { error: 'STORE_OPS_TOKEN must be set before the store ops routes serve' },
    503,
  )

const unauthorized = () => json({ error: 'unauthorized' }, 401)

export function parityHandler(
  deps: ParityHandlerDeps,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const token = deps.token()
    if (!token) return tokenUnset()
    if (
      !bearerAuthorized(request, token) &&
      !queryTokenAuthorized(request, token)
    ) {
      return unauthorized()
    }
    try {
      const report = await deps.parity(Date.now())
      // 409 keeps "tap until SAFE" legible from a phone: the verdict is in
      // the status line, the full report in the body either way.
      return json(report, report.safeToCutOver ? 200 : 409)
    } catch (err) {
      // Connection errors carry hostnames and ports — log them, never
      // serve them.
      console.error('[store/parity] failed', err)
      return json({ error: 'parity check failed' }, 500)
    }
  }
}

export function dropHandler(
  deps: DropHandlerDeps,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const token = deps.token()
    if (!token) return tokenUnset()
    if (!bearerAuthorized(request, token)) return unauthorized()
    const confirmAsked =
      new URL(request.url).searchParams.get('confirm') === 'drop'
    if (confirmAsked && request.method !== 'POST') {
      return json({ error: 'a confirmed drop must be POSTed' }, 405)
    }
    const confirm = confirmAsked && request.method === 'POST'
    try {
      const outcome = await deps.drop(Date.now(), confirm)
      if (outcome.kind === 'dropped') {
        // The one deletion in the system gets a success-side record; the
        // response body is otherwise the only trace and nobody may read it.
        console.log('[store/drop] dropped event keyspace', outcome.deleted)
      }
      return json(outcome, outcome.kind === 'refused' ? 409 : 200)
    } catch (err) {
      console.error('[store/drop] failed', err)
      return json({ error: 'store drop failed' }, 500)
    }
  }
}

export function runStoreParity(nowMs: number): Promise<ParityReport> {
  return withStoreEnv((redisUrl, databaseUrl) =>
    withOneShotStoreClients(
      { redisUrl, databaseUrl },
      (err) => console.error('[store/ops] redis error', err),
      ({ redis, db }) => verifyStoreParity({ redis, db, nowMs }),
    ),
  )
}

export function runStoreDrop(
  nowMs: number,
  confirm: boolean,
): Promise<DropOutcome> {
  return withStoreEnv((redisUrl, databaseUrl) =>
    withOneShotStoreClients(
      { redisUrl, databaseUrl },
      (err) => console.error('[store/ops] redis error', err),
      ({ redis, db }) => dropEventKeyspace({ redis, db, nowMs, confirm }),
    ),
  )
}

function withStoreEnv<T>(
  fn: (redisUrl: string, databaseUrl: string) => Promise<T>,
): Promise<T> {
  const redisUrl = process.env.REDIS_URL
  const databaseUrl = process.env.DATABASE_URL
  if (!redisUrl || !databaseUrl) {
    return Promise.reject(
      new Error('REDIS_URL and DATABASE_URL must both be set'),
    )
  }
  return fn(redisUrl, databaseUrl)
}
