import '@tanstack/react-start/server-only'
import { bearerAuthorized, tokenEquals } from '#/lib/http/bearer-auth'
import { verifyStoreParity } from './parity'
import { withOneShotStoreClients } from './store-clients'
import type { ParityReport } from './parity'

// The HTTP face of the VEN-972 store comparison: /api/store/parity wraps the
// same gate as `pnpm store:verify`, but runs where REDIS_URL and DATABASE_URL
// actually exist. Every secret-bearing env var on this project is
// sensitive-flagged in Vercel — `vercel env pull` returns empty strings — so
// the operator script cannot run anywhere but inside a deployment. Running
// here also closes the script's horizon trap: EVENT_MAX_AGE_DAYS is
// production's by construction, never a mismatched local value producing a
// false SAFE.
//
// The cutover's deletion half (/api/store/drop, db/drop.ts) was removed once
// it had run: nothing refills the redis event keyspace — with a database
// configured, event upserts skip redis entirely and only deletes still reach
// it — so a second drop has nothing to delete, while a standing
// token-guarded endpoint whose success path erases the event store does not
// expire with the need for it. Reconstruct it from git history if a future
// cutover ever needs one.
//
// Guard model: the route refuses to serve without STORE_OPS_TOKEN (503) —
// fail closed, because the fresh-deploy state is "var not set yet" and the
// report samples real event URIs and DIDs while every run pays a full
// double-store sweep. Unlike CRON_SECRET there is no platform contract
// making an unset token mean "nobody calls this". The report accepts the
// token as a Bearer header or a ?token= query param (phone-tappable; it
// authorizes nothing destructive and nothing mutating remains behind it).

type AuthDeps = {
  // Read per-request, not at module load, so a token set in the dashboard
  // applies on the next invocation without a redeploy.
  token: () => string | undefined
}

export type ParityHandlerDeps = AuthDeps & {
  parity: (nowMs: number) => Promise<ParityReport>
}

// Verdicts must never be cached: a replayed 200 SAFE from a browser or proxy
// cache would be read as the live state of a store that has since diverged.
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

export function runStoreParity(nowMs: number): Promise<ParityReport> {
  return withStoreEnv((redisUrl, databaseUrl) =>
    withOneShotStoreClients(
      { redisUrl, databaseUrl },
      (err) => console.error('[store/ops] redis error', err),
      ({ redis, db }) => verifyStoreParity({ redis, db, nowMs }),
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
