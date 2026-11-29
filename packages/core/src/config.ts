// Every environment variable this package reads, in one place. Nothing else in
// core touches `process.env`: a host that wants to run the backend has one file
// to read, and a variable cannot be renamed in one module and missed in
// another.
//
// Read at call time, never snapshotted here. Core is loaded by a Vite dev
// server (which merges `.env` into `process.env` after some modules are
// already imported), by a node entry point, and by a test run that sets a
// variable in `beforeEach` — an eager read would serve one of those three a
// stale value. Callers that want today's module-load snapshot still take one;
// this module just stops being the reason they cannot choose.
//
// `process` is reached through a guard because apps/web's client build resolves
// this package's browser-safe modules and a browser has no `process`. The guard
// makes a browser read undefined — the same answer an unset variable gives —
// rather than a ReferenceError at the first call.

function env(name: string): string | undefined {
  if (typeof process === 'undefined') return undefined
  return process.env[name]
}

/** Comma-separated env list → trimmed, deduped values. */
export function parseCsvList(raw: string | undefined): string[] {
  if (!raw) return []
  const out = new Set<string>()
  for (const part of raw.split(',')) {
    const v = part.trim()
    if (v) out.add(v)
  }
  return [...out]
}

// Number('') is 0, so a set-but-empty variable would silently zero out a batch
// size or cadence instead of using the default. Every consumer is a size or a
// duration, so negatives fall back too.
export function envNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

/**
 * The tuning knobs: a variable name and the value used when it is unset. Here
 * rather than beside their consumers so the whole set an operator can turn is
 * one table, and so none of them can be read with a different default from two
 * places. Clamping stays at the consumer, where the reason for the bound is.
 */
const KNOBS = {
  pgPoolMax: ['PG_POOL_MAX', 10],
  pgConnectTimeoutMs: ['PG_CONNECT_TIMEOUT_MS', 5_000],
  pgQueryTimeoutMs: ['PG_QUERY_TIMEOUT_MS', 10_000],
  pgGateWaitMs: ['PG_GATE_WAIT_MS', 60_000],

  redisMaxActivity: ['REDIS_MAX_ACTIVITY', 500],

  // Requests one caller may send a minute. Generous on purpose: a feed page is
  // several reads and a viewer browsing fast is dozens a minute, so these are
  // set where a scraper hits them and a person does not. Zero turns the
  // ceiling off, which is the escape hatch for a deployment that would rather
  // be slow than refuse anyone.
  rateLimitReadPerMinute: ['RATE_LIMIT_READ_PER_MINUTE', 600],
  rateLimitWritePerMinute: ['RATE_LIMIT_WRITE_PER_MINUTE', 120],
  // Proxied image bytes, which are counted apart from the reads for a reason:
  // one feed page is a handful of API calls but a cache miss on every card's
  // artwork, so sharing the read budget would have a few image-heavy pages
  // spend a viewer's ability to read the feed at all.
  rateLimitMediaPerMinute: ['RATE_LIMIT_MEDIA_PER_MINUTE', 600],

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

/** The variable each knob reads, for the guard that keeps the table honest. */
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

/**
 * What may name the deployment, in precedence order: `DEPLOY_ENV` so a host
 * that is not Vercel can say it, then the variable Vercel sets itself. The one
 * place in this workspace that maps a platform's variable onto our own notion
 * of an environment, so that a build step and a running process cannot
 * disagree about which deployment they are.
 */
export const DEPLOY_ENV_VARIABLES = ['DEPLOY_ENV', 'VERCEL_ENV'] as const

/**
 * Which deployment this is: `production`, or anything else (a preview, a
 * branch deploy, a dev box). Takes its reader so a build step can ask the same
 * question of an environment that is not this process's.
 */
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
 * This process's deployment. What `environmentKey` keys off, to keep one
 * environment's redis keys out of another's.
 *
 * Nothing else may read these variables for *this* question: an operator
 * setting `DEPLOY_ENV` is namespacing redis, and `appUrl` below reading it too
 * would make `DEPLOY_ENV=production` on a preview retarget the OAuth client
 * identity at the production host and break every login there.
 */
export function deployEnv(): string {
  return resolveDeployEnv(env)
}

/**
 * Whether this really is the production deployment — every variable that names
 * one agreeing, not the first that answers.
 *
 * Deliberately not `deployEnv() === 'production'`, because precedence is the
 * wrong rule for an irreversible step. `DEPLOY_ENV=production` on a preview is
 * a legitimate thing to set: it is how a preview is told to share production's
 * redis namespace. A build that read it as "push the schema" would then apply
 * an unreviewed branch's migrations to the one database every environment
 * shares, and the host's own variable — which still says `preview` — is the
 * thing that knows better.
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
 * A scheme-less value is tolerated throughout (the Vercel variables are
 * scheme-less, which invites the same mistake in `APP_URL`, `WEB_ORIGINS` and
 * the front end's `VITE_API_BASE_URL`). Loopback hosts get http, not https:
 * guessing https for `localhost:3000` would mark the deployment secure, emit
 * Secure cookies over http, and break every dev login silently.
 *
 * Exported because apps/web reads an origin of its own and the rule has to be
 * the same one: a second copy is how `localhost` starts getting https in one
 * place and not the other.
 */
export function withScheme(raw: string): string {
  if (raw.includes('://')) return raw
  return /^(localhost|127\.)/.test(raw) ? `http://${raw}` : `https://${raw}`
}

/**
 * Whether a string is a URL at all.
 *
 * `new URL` in a try rather than the obvious `canParse`, which is newer than
 * the browser target apps/web builds its client for — and these readers are in
 * the half of this package that reaches a browser, where the ReferenceError
 * would be a blank page rather than a failed read
 * (`apps/web/src/lib/client-safe-imports.test.ts`).
 */
export function parseUrl(value: string): URL | undefined {
  try {
    return new URL(value)
  } catch {
    return undefined
  }
}

/** Whether a string is a URL at all. `parseUrl` where the URL itself is wanted. */
export function parsesUrl(value: string): boolean {
  return parseUrl(value) !== undefined
}

/**
 * Public origin of the deployment, scheme included, or undefined when nothing
 * configures one. `APP_URL` is the neutral name; the Vercel variables are the
 * fallback the deployed app runs on today — production uses the stable alias so
 * OAuth redirects keep a single client identity, previews use their own
 * deployment URL so a redirect stays on the preview origin.
 */
export function appUrl(): string | undefined {
  const raw = env('APP_URL')
  if (raw) {
    const url = withScheme(raw)
    // A malformed APP_URL degrades to no configured origin rather than
    // throwing from every request that builds a URL from it.
    if (!parsesUrl(url)) {
      if (!warnedBadAppUrl) {
        warnedBadAppUrl = true
        console.error(`APP_URL is not a valid URL, ignoring it: ${raw}`)
      }
      return undefined
    }
    return url
  }
  // `VERCEL_ENV`, not `deployEnv()`: this branch picks between two Vercel
  // variables, so the condition is Vercel's own notion of production.
  const productionHost = env('VERCEL_PROJECT_PRODUCTION_URL')
  if (env('VERCEL_ENV') === 'production' && productionHost) {
    return `https://${productionHost}`
  }
  const deploymentHost = env('VERCEL_URL')
  if (deploymentHost) return `https://${deploymentHost}`
  return undefined
}

/**
 * Origin the atproto OAuth client identity lives on: the one serving
 * `/oauth/client-metadata.json` and taking the callback.
 *
 * Its own variable rather than `appUrl()`, because the two are different hosts
 * in the deployment this workspace is built for. With the API proxied under
 * the front end's hostname the browser only ever sees the front end, so the
 * client id — a URL a PDS has on file — stays on that origin while this
 * service's own is elsewhere. Unset it *is* `appUrl()`, which is the
 * single-origin deployment and the origin every grant in existence was given
 * to.
 *
 * Moving it mints a new client: every grant viewers gave the old one stops
 * applying and they re-consent on their PDS. There is no migration for that —
 * a client_id is not transferable — so this variable is how the move is made
 * deliberately rather than as a side effect of naming this service.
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

/**
 * Shared secret the ingest cron presents as a bearer token.
 *
 * Blank is unset, which is how both a dashboard field and `.env.example`'s
 * `CRON_SECRET=` say it. Normalized here rather than at each reader: the cron
 * middleware leaves the route open on a falsy secret and the rate limiter
 * exempts that route while one is configured, so two spellings of "configured"
 * would exempt an open route from the only ceiling left on it.
 */
export function cronSecret(): string | undefined {
  const value = env('CRON_SECRET')?.trim()
  return value === '' ? undefined : value
}

/**
 * Shared secret the front end's *server* presents, so the API can tell its own
 * deployment's renders from anything else calling it.
 *
 * It authorizes nothing, and must never be made to: the browser reaches the
 * API through a rewrite that forwards its own headers, so a value this side
 * holds cannot travel on a browser call at all, and one shipped in the client
 * bundle would not be a secret. What it buys is attribution — a request
 * carrying it is the only one whose forwarded client address the rate limiter
 * trusts, without which a whole deployment's server renders count into one
 * bucket.
 *
 * An empty value is unset: it is how a dashboard field says "not set", and
 * keeping it would have an empty presented token match.
 */
export function serviceToken(): string | undefined {
  const value = env('SERVICE_TOKEN')?.trim()
  return value === '' ? undefined : value
}

let warnedBadOauthOrigin = false
let warnedBadWebOrigin = false

/**
 * Origins a browser front end may call the API from, normalized to bare
 * origins so a configured `https://events.onandon.cc/` still matches an
 * `Origin: https://events.onandon.cc` header.
 *
 * One list, because CORS and the CSRF check must read the same one: an origin
 * CORS permits and CSRF rejects is a feature that half works. Falling back to
 * `appUrl()` keeps a single-origin deployment working with nothing set, which
 * is what a dev box and a one-process test are.
 *
 * Scheme-less values are tolerated on the same terms as `APP_URL`, which is
 * the variable an operator copies this one from. A bare `events.onandon.cc`
 * dropped instead would leave the allowlist empty with the fallback already
 * skipped — CORS blocking the front end and every cookie-bearing mutation
 * answering 403, behind a single console line.
 */
export function webOrigins(): string[] {
  const configured = parseCsvList(env('WEB_ORIGINS'))
  const raw = configured.length > 0 ? configured : [appUrl() ?? '']
  const out = new Set<string>()
  for (const value of raw) {
    if (!value) continue
    const origin = parseUrl(withScheme(value))?.origin
    // `null` is what a non-special scheme parses to, and it is also the literal
    // an opaque origin sends; allowlisting it would match those requests.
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
 * Origin of the front end that the links in a generated document point at.
 *
 * Not `appUrl()`, which is this *service's* origin: once the API is its own
 * deployment, an event page does not live there, and a calendar entry or a
 * feed item resolving to `api.…/events/…` is a dead link in every subscriber's
 * reader — written once and kept, since a reader files the first copy of an
 * item it sees.
 *
 * The first `WEB_ORIGINS` entry, so the ordering of that list is load-bearing:
 * it is an allowlist for CORS and CSRF, and the canonical front end leads it.
 * With nothing configured it is `appUrl()` through that list's own fallback,
 * which is right for a single-origin deployment: a dev box, or a test.
 */
export function webAppOrigin(): string | undefined {
  return webOrigins()[0]
}

/** Bluesky's public appview, the default for every unauthenticated read. */
export const PUBLIC_APPVIEW_URL = 'https://public.api.bsky.app'

/** Single override, so every appview caller reroutes together. */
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

/** Raw `EVENT_MAX_AGE_DAYS`; the ingest horizon clamps it (`ingestCutoffMs`). */
export function eventMaxAgeDaysRaw(): string | undefined {
  return env('EVENT_MAX_AGE_DAYS')
}

/** Raw `JETSTREAM_COLLECTIONS`; empty means the built-in collection set. */
export function eventCollectionsRaw(): string | undefined {
  return env('JETSTREAM_COLLECTIONS')
}

/**
 * OpenCage's API key, which is also what selects the geocoding provider: with
 * one set the address lookup goes to OpenCage, and with none to Nominatim,
 * which needs no key (see geo/geocode.ts).
 */
export function opencageApiKey(): string | undefined {
  return env('OPENCAGE_API_KEY')?.trim() || undefined
}

/** Raw `VENUE_SEED_DIDS`: repos the backfill always knows about. */
export function venueSeedDidsRaw(): string | undefined {
  return env('VENUE_SEED_DIDS')
}

/**
 * Server-side PostHog capture. The `VITE_` names are what the deployment
 * already sets for the browser bundle, and the server reads the same pair so
 * the two cannot point at different projects.
 */
export function posthogServerConfig(): { key?: string; host?: string } {
  return {
    key: env('VITE_POSTHOG_KEY')?.trim() || undefined,
    host: env('VITE_POSTHOG_HOST')?.trim() || undefined,
  }
}

/** True in a production build, where a misconfiguration warning is noise. */
export function isProductionBuild(): boolean {
  return env('NODE_ENV') === 'production'
}
