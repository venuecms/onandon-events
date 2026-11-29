// The only module in core that reads the environment. Read at call time, never
// snapshotted: Vite merges `.env` after some modules load, and tests set vars
// in `beforeEach`. `process` is guarded because a browser has none.

function env(name: string): string | undefined {
  if (typeof process === 'undefined') return undefined
  return process.env[name]
}

export function parseCsvList(raw: string | undefined): string[] {
  if (!raw) return []
  const out = new Set<string>()
  for (const part of raw.split(',')) {
    const v = part.trim()
    if (v) out.add(v)
  }
  return [...out]
}

// Number('') is 0, so empty and negative values fall back to the default.
export function envNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

/** Every operator knob with its default, in one table. Clamping stays at the consumer. */
const KNOBS = {
  pgPoolMax: ['PG_POOL_MAX', 10],
  pgConnectTimeoutMs: ['PG_CONNECT_TIMEOUT_MS', 5_000],
  pgQueryTimeoutMs: ['PG_QUERY_TIMEOUT_MS', 10_000],
  pgGateWaitMs: ['PG_GATE_WAIT_MS', 60_000],

  redisMaxActivity: ['REDIS_MAX_ACTIVITY', 500],

  backfillPdsTtlMs: ['BACKFILL_PDS_TTL_MS', 24 * 60 * 60 * 1000],
  backfillFetchTimeoutMs: ['BACKFILL_FETCH_TIMEOUT_MS', 10_000],
  backfillReconcileMax: ['BACKFILL_RECONCILE_MAX', 500],
  backfillReconcileSweepMax: ['BACKFILL_RECONCILE_SWEEP_MAX', 2_000],
  backfillResyncMs: ['BACKFILL_RESYNC_MS', 6 * 60 * 60 * 1000],
  backfillBatchSize: ['BACKFILL_BATCH_SIZE', 50],
  backfillRetryMs: ['BACKFILL_RETRY_MS', 15 * 60 * 1000],
  backfillSweepDeadlineMs: ['BACKFILL_SWEEP_DEADLINE_MS', 210_000],
  backfillStaleMs: ['BACKFILL_STALE_MS', 300_000],

  jetstreamHistoryDays: ['JETSTREAM_HISTORY_DAYS', 30],
  jetstreamMaxLookbackDays: ['JETSTREAM_MAX_LOOKBACK_DAYS', 30],
  jetstreamReplayMs: ['JETSTREAM_REPLAY_MS', 55_000],
  jetstreamIdleMs: ['JETSTREAM_IDLE_MS', 20_000],
  jetstreamRefreshMs: ['JETSTREAM_REFRESH_MS', 60_000],
  postReplayMs: ['POST_REPLAY_MS', 45_000],
  postLookbackMin: ['POST_LOOKBACK_MIN', 60],
  ingestLeaseMs: ['INGEST_LEASE_MS', 300_000],
  coldBackfillBatch: ['COLD_BACKFILL_BATCH', 12],
  coldSweepBudgetMs: ['COLD_SWEEP_BUDGET_MS', 8_000],

  discoveryIntervalMs: ['DISCOVERY_INTERVAL_MS', 60 * 60_000],
} as const satisfies Record<string, readonly [string, number]>

export type Knob = keyof typeof KNOBS

export function knob(name: Knob): number {
  const [variable, fallback] = KNOBS[name]
  return envNumber(env(variable), fallback)
}

export function knobVariable(name: Knob): string {
  return KNOBS[name][0]
}

export function databaseUrl(): string | undefined {
  return env('DATABASE_URL')
}

export function redisUrl(): string | undefined {
  return env('REDIS_URL')
}

export function redisKeyPrefix(): string {
  return env('REDIS_KEY_PREFIX') ?? 'venue:v1'
}

/** Precedence order: our own name, then the host's. The one place a platform variable maps to ours. */
export const DEPLOY_ENV_VARIABLES = ['DEPLOY_ENV', 'VERCEL_ENV'] as const

/** Takes its reader so a build step can ask about an environment that is not this process's. */
export function resolveDeployEnv(
  read: (name: string) => string | undefined,
): string {
  for (const name of DEPLOY_ENV_VARIABLES) {
    const value = read(name)?.trim()
    if (value) return value
  }
  return 'development'
}

/**
 * Namespaces redis keys. Nothing else may read these for this question:
 * `DEPLOY_ENV=production` on a preview must not retarget the OAuth client.
 */
export function deployEnv(): string {
  return resolveDeployEnv(env)
}

/**
 * Every variable must agree, not the first that answers: a preview may set
 * `DEPLOY_ENV=production` to share redis, and must not push its migrations.
 */
export function isProductionDeploy(
  read: (name: string) => string | undefined,
): boolean {
  const named = DEPLOY_ENV_VARIABLES.map((name) => read(name)?.trim()).filter(
    (value) => value !== undefined && value !== '',
  )
  return named.length > 0 && named.every((value) => value === 'production')
}

let warnedBadAppUrl = false

/**
 * Loopback hosts get http: https for `localhost` would emit Secure cookies over
 * http and silently break dev logins. Exported so apps/web applies the same rule.
 */
export function withScheme(raw: string): string {
  if (raw.includes('://')) return raw
  return /^(localhost|127\.)/.test(raw) ? `http://${raw}` : `https://${raw}`
}

/** `new URL` in a try, not `canParse`, which is newer than apps/web's browser target. */
export function parseUrl(value: string): URL | undefined {
  try {
    return new URL(value)
  } catch {
    return undefined
  }
}

export function parsesUrl(value: string): boolean {
  return parseUrl(value) !== undefined
}

/**
 * Undefined when unconfigured. On Vercel, production uses the stable alias so
 * OAuth keeps one client identity; previews stay on their own origin.
 */
export function appUrl(): string | undefined {
  const raw = env('APP_URL')
  if (raw) {
    const url = withScheme(raw)
    // Malformed degrades to unconfigured rather than throwing on every request.
    if (!parsesUrl(url)) {
      if (!warnedBadAppUrl) {
        warnedBadAppUrl = true
        console.error(`APP_URL is not a valid URL, ignoring it: ${raw}`)
      }
      return undefined
    }
    return url
  }
  // `VERCEL_ENV`, not `deployEnv()`: this picks between two Vercel variables.
  const productionHost = env('VERCEL_PROJECT_PRODUCTION_URL')
  if (env('VERCEL_ENV') === 'production' && productionHost) {
    return `https://${productionHost}`
  }
  const deploymentHost = env('VERCEL_URL')
  if (deploymentHost) return `https://${deploymentHost}`
  return undefined
}

/**
 * The origin serving the OAuth client metadata; defaults to `appUrl()`. Changing
 * it mints a new client_id, and every existing grant must re-consent.
 */
export function oauthClientOrigin(): string | undefined {
  const raw = env('OAUTH_CLIENT_ORIGIN')
  if (!raw) return appUrl()
  const url = withScheme(raw)
  if (!parsesUrl(url)) {
    if (!warnedBadOauthOrigin) {
      warnedBadOauthOrigin = true
      console.error(
        `OAUTH_CLIENT_ORIGIN is not a valid URL, ignoring it: ${raw}`,
      )
    }
    return appUrl()
  }
  return new URL(url).origin
}

export function cronSecret(): string | undefined {
  return env('CRON_SECRET')
}

let warnedBadOauthOrigin = false
let warnedBadWebOrigin = false

/**
 * One list for CORS and CSRF, so they cannot disagree. Falls back to `appUrl()`.
 * Scheme-less values are tolerated, as for `APP_URL`.
 */
export function webOrigins(): string[] {
  const configured = parseCsvList(env('WEB_ORIGINS'))
  const raw = configured.length > 0 ? configured : [appUrl() ?? '']
  const out = new Set<string>()
  for (const value of raw) {
    if (!value) continue
    const origin = parseUrl(withScheme(value))?.origin
    // `null` is also what an opaque origin sends; allowlisting it would match those.
    if (!origin || origin === 'null') {
      if (!warnedBadWebOrigin) {
        warnedBadWebOrigin = true
        console.error(
          `WEB_ORIGINS holds a value that is not an origin: ${value}`,
        )
      }
      continue
    }
    out.add(origin)
  }
  return [...out]
}

/**
 * Where generated documents link (calendar, RSS), which is not this service's
 * origin. The first `WEB_ORIGINS` entry, so that list's order is load-bearing.
 */
export function webAppOrigin(): string | undefined {
  return webOrigins()[0]
}

export const PUBLIC_APPVIEW_URL = 'https://public.api.bsky.app'

export function appviewUrl(): string {
  return env('ATPROTO_APPVIEW_URL') ?? PUBLIC_APPVIEW_URL
}

export function plcDirectoryUrl(): string {
  return env('PLC_DIRECTORY_URL') ?? 'https://plc.directory'
}

export function relayUrl(): string {
  return env('ATPROTO_RELAY_URL') ?? 'https://relay1.us-east.bsky.network'
}

export function jetstreamHost(): string {
  return env('JETSTREAM_HOST') ?? 'jetstream2.us-east.bsky.network'
}

/** The ingest horizon clamps it (`ingestCutoffMs`). */
export function eventMaxAgeDaysRaw(): string | undefined {
  return env('EVENT_MAX_AGE_DAYS')
}

/** Empty means the built-in collection set. */
export function eventCollectionsRaw(): string | undefined {
  return env('JETSTREAM_COLLECTIONS')
}

/** Also selects the geocoder: OpenCage when set, Nominatim otherwise. */
export function opencageApiKey(): string | undefined {
  return env('OPENCAGE_API_KEY')?.trim() || undefined
}

export function venueSeedDidsRaw(): string | undefined {
  return env('VENUE_SEED_DIDS')
}

/** The browser's `VITE_` pair, so server and client cannot point at different projects. */
export function posthogServerConfig(): { key?: string; host?: string } {
  return {
    key: env('VITE_POSTHOG_KEY')?.trim() || undefined,
    host: env('VITE_POSTHOG_HOST')?.trim() || undefined,
  }
}

export function isProductionBuild(): boolean {
  return env('NODE_ENV') === 'production'
}
