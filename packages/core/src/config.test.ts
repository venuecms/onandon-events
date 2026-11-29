import { afterEach, describe, expect, it } from 'vitest'
import {
  appUrl,
  appviewUrl,
  deployEnv,
  isProductionDeploy,
  envNumber,
  knob,
  knobVariable,
  oauthClientOrigin,
  parseCsvList,
  posthogServerConfig,
  PUBLIC_APPVIEW_URL,
  redisKeyPrefix,
  serviceToken,
  webAppOrigin,
  webOrigins,
} from './config.ts'
import type { Knob } from './config.ts'

// Every knob, listed again here rather than read off the table: a knob added
// to config.ts without a line here is one nothing below ever reads.
const EVERY_KNOB: Array<Knob> = [
  'pgPoolMax',
  'pgConnectTimeoutMs',
  'pgQueryTimeoutMs',
  'pgGateWaitMs',
  'redisMaxActivity',
  'rateLimitReadPerMinute',
  'rateLimitWritePerMinute',
  'rateLimitMediaPerMinute',
  'backfillPdsTtlMs',
  'backfillFetchTimeoutMs',
  'backfillReconcileMax',
  'backfillReconcileSweepMax',
  'backfillResyncMs',
  'backfillBatchSize',
  'backfillRetryMs',
  'backfillSweepDeadlineMs',
  'backfillStaleMs',
  'jetstreamHistoryDays',
  'jetstreamMaxLookbackDays',
  'jetstreamReplayMs',
  'jetstreamIdleMs',
  'jetstreamRefreshMs',
  'postReplayMs',
  'postLookbackMin',
  'ingestLeaseMs',
  'coldBackfillBatch',
  'coldSweepBudgetMs',
  'discoveryIntervalMs',
]

const OWNED = [
  'APP_URL',
  'ATPROTO_APPVIEW_URL',
  'DEPLOY_ENV',
  'REDIS_KEY_PREFIX',
  'SERVICE_TOKEN',
  'VERCEL_ENV',
  'VERCEL_PROJECT_PRODUCTION_URL',
  'VERCEL_URL',
  'VITE_POSTHOG_HOST',
  'VITE_POSTHOG_KEY',
  'WEB_ORIGINS',
  ...EVERY_KNOB.map(knobVariable),
]

// The suite reads real environment variables, so it has to leave none behind
// for the store and ingest suites sharing the run.
afterEach(() => {
  for (const name of OWNED) delete process.env[name]
})

describe('envNumber', () => {
  it('parses a numeric value', () => {
    expect(envNumber('2500', 50)).toBe(2500)
    expect(envNumber('0', 50)).toBe(0)
  })

  it('falls back when unset, empty, or non-numeric', () => {
    expect(envNumber(undefined, 50)).toBe(50)
    // Number('') === 0, which would silently disable whatever the variable
    // configures; a set-but-empty var must mean "use the default".
    expect(envNumber('', 50)).toBe(50)
    expect(envNumber('   ', 50)).toBe(50)
    expect(envNumber('abc', 50)).toBe(50)
    expect(envNumber('Infinity', 50)).toBe(50)
  })

  it('falls back on negative values — every consumer is a size or duration', () => {
    expect(envNumber('-1', 50)).toBe(50)
    expect(envNumber('-21600000', 50)).toBe(50)
  })
})

describe('parseCsvList', () => {
  it('trims, drops empties and dedupes', () => {
    expect(parseCsvList(' a , b ,,a ')).toEqual(['a', 'b'])
    expect(parseCsvList(undefined)).toEqual([])
    expect(parseCsvList('')).toEqual([])
  })
})

describe('the knob table', () => {
  it('reads each knob from the variable it names', () => {
    for (const name of EVERY_KNOB) {
      process.env[knobVariable(name)] = '7'
      expect(knob(name), name).toBe(7)
      delete process.env[knobVariable(name)]
    }
  })

  // One variable serving two knobs would make an operator's override land in
  // a place they did not ask for.
  it('gives every knob its own variable', () => {
    const variables = EVERY_KNOB.map(knobVariable)
    expect(new Set(variables).size).toBe(variables.length)
  })

  // Read per call, not snapshotted at import: a Vite dev server merges `.env`
  // into process.env after some modules are already loaded.
  it('reads the variable again on the next call', () => {
    expect(knob('jetstreamReplayMs')).toBe(55_000)
    process.env.JETSTREAM_REPLAY_MS = '1000'
    expect(knob('jetstreamReplayMs')).toBe(1_000)
  })
})

describe('deployEnv', () => {
  it('prefers the neutral name over the Vercel one', () => {
    process.env.VERCEL_ENV = 'preview'
    process.env.DEPLOY_ENV = 'production'
    expect(deployEnv()).toBe('production')
  })

  it('falls back to the Vercel name, then to development', () => {
    process.env.VERCEL_ENV = 'preview'
    expect(deployEnv()).toBe('preview')
    delete process.env.VERCEL_ENV
    expect(deployEnv()).toBe('development')
  })

  it('reads a blank value as unset rather than as an environment', () => {
    process.env.DEPLOY_ENV = '  '
    process.env.VERCEL_ENV = 'preview'
    expect(deployEnv()).toBe('preview')
  })
})

// A different rule from `deployEnv`'s precedence, and deliberately: the step
// that reads this applies migrations, so every variable that names a
// deployment has to agree. `DEPLOY_ENV=production` on a preview is how a
// preview is told to share production's redis keys — a legitimate setting that
// must not also become permission to push a schema.
describe('isProductionDeploy', () => {
  const asked = (deployment: Record<string, string>) =>
    isProductionDeploy((name) => deployment[name])

  it('is true where the only variable set says production', () => {
    expect(asked({ DEPLOY_ENV: 'production' })).toBe(true)
    expect(asked({ VERCEL_ENV: 'production' })).toBe(true)
    expect(asked({ DEPLOY_ENV: 'production', VERCEL_ENV: 'production' })).toBe(
      true,
    )
  })

  it('is false when they disagree, whichever way round', () => {
    expect(asked({ DEPLOY_ENV: 'production', VERCEL_ENV: 'preview' })).toBe(
      false,
    )
    expect(asked({ DEPLOY_ENV: 'preview', VERCEL_ENV: 'production' })).toBe(
      false,
    )
  })

  it('is false where nothing names a deployment at all', () => {
    expect(asked({})).toBe(false)
    expect(asked({ DEPLOY_ENV: '   ' })).toBe(false)
  })
})

describe('appUrl', () => {
  it('takes APP_URL ahead of anything Vercel sets', () => {
    process.env.VERCEL_URL = 'deployment.vercel.app'
    process.env.APP_URL = 'https://onandon.example'
    expect(appUrl()).toBe('https://onandon.example')
  })

  it('adds https to a scheme-less value, and http to a loopback one', () => {
    process.env.APP_URL = 'onandon.example'
    expect(appUrl()).toBe('https://onandon.example')
    process.env.APP_URL = 'localhost:3000'
    expect(appUrl()).toBe('http://localhost:3000')
    process.env.APP_URL = '127.0.0.1:3000'
    expect(appUrl()).toBe('http://127.0.0.1:3000')
  })

  it('ignores an unparseable APP_URL rather than throwing', () => {
    process.env.APP_URL = 'http://'
    expect(appUrl()).toBeUndefined()
  })

  it('uses the production alias only in production, else the deployment URL', () => {
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'onandon.example'
    process.env.VERCEL_URL = 'deployment.vercel.app'
    process.env.VERCEL_ENV = 'preview'
    expect(appUrl()).toBe('https://deployment.vercel.app')
    process.env.VERCEL_ENV = 'production'
    expect(appUrl()).toBe('https://onandon.example')
  })

  // DEPLOY_ENV namespaces redis and nothing else. Reading it here would make
  // setting it on a preview serve that preview the production OAuth identity,
  // whose redirect_uri points at another host — every login there fails.
  it('is not retargeted by DEPLOY_ENV', () => {
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'onandon.example'
    process.env.VERCEL_URL = 'deployment.vercel.app'
    process.env.VERCEL_ENV = 'preview'
    process.env.DEPLOY_ENV = 'production'
    expect(appUrl()).toBe('https://deployment.vercel.app')
  })

  it('is undefined when nothing configures an origin', () => {
    expect(appUrl()).toBeUndefined()
  })
})

describe('oauthClientOrigin', () => {
  it('is the deployment origin when nothing names one', () => {
    process.env.APP_URL = 'https://api.atoll.example'
    expect(oauthClientOrigin()).toBe('https://api.atoll.example')
  })

  // The proxied deployment: the browser only ever sees the front end, so the
  // client id stays there while this service answers somewhere else. Without
  // the override the identity would follow APP_URL onto a host whose cookie
  // the front end's origin can never send.
  it('takes the front end’s origin when one is configured', () => {
    process.env.APP_URL = 'https://api.atoll.example'
    process.env.OAUTH_CLIENT_ORIGIN = 'https://atoll.example'
    expect(oauthClientOrigin()).toBe('https://atoll.example')
  })

  it('normalizes to a bare origin, like every other origin here', () => {
    process.env.OAUTH_CLIENT_ORIGIN = 'atoll.example/oauth/callback'
    expect(oauthClientOrigin()).toBe('https://atoll.example')
  })

  // A malformed value falls back rather than throwing: every login would
  // otherwise fail on a variable nobody is looking at.
  it('ignores a value that is not a URL', () => {
    process.env.APP_URL = 'https://api.atoll.example'
    process.env.OAUTH_CLIENT_ORIGIN = 'http://'
    expect(oauthClientOrigin()).toBe('https://api.atoll.example')
  })

  it('is undefined when nothing configures either', () => {
    expect(oauthClientOrigin()).toBeUndefined()
  })
})

describe('serviceToken', () => {
  it('reads the variable', () => {
    process.env.SERVICE_TOKEN = 'a-shared-secret'
    expect(serviceToken()).toBe('a-shared-secret')
  })

  // A dashboard field says "not set" by being empty, and an empty expected
  // token would match an empty presented one.
  it('treats an empty or blank value as unset', () => {
    expect(serviceToken()).toBeUndefined()
    process.env.SERVICE_TOKEN = ''
    expect(serviceToken()).toBeUndefined()
    process.env.SERVICE_TOKEN = '   '
    expect(serviceToken()).toBeUndefined()
  })
})

describe('webOrigins', () => {
  it('normalizes each configured value to a bare origin', () => {
    process.env.WEB_ORIGINS =
      'https://events.onandon.cc/, https://www.onandon.cc/x?y=1'
    expect(webOrigins()).toEqual([
      'https://events.onandon.cc',
      'https://www.onandon.cc',
    ])
  })

  it('falls back to the deployment origin when nothing is configured', () => {
    process.env.APP_URL = 'https://onandon.example'
    expect(webOrigins()).toEqual(['https://onandon.example'])
  })

  it('answers empty when neither is configured, so nothing is allowed', () => {
    expect(webOrigins()).toEqual([])
  })

  // Tolerated on the same terms as APP_URL, the variable this one is copied
  // from. Dropping it would leave the list empty with the fallback already
  // skipped: CORS blocks the front end and every mutation answers 403.
  it('reads a scheme-less value the way APP_URL does', () => {
    process.env.WEB_ORIGINS = 'events.onandon.cc, localhost:3000'
    expect(webOrigins()).toEqual([
      'https://events.onandon.cc',
      'http://localhost:3000',
    ])
  })

  it('drops a value that is not an origin at all', () => {
    process.env.WEB_ORIGINS = 'http://, https://onandon.example'
    expect(webOrigins()).toEqual(['https://onandon.example'])
  })

  // `null` is the literal an opaque origin (a sandboxed iframe, a file:// page)
  // sends, and what a non-special scheme parses to. Neither may ever match.
  it('never allows the string null', () => {
    process.env.WEB_ORIGINS = 'null, app://local, https://onandon.example'
    expect(webOrigins()).not.toContain('null')
    expect(webOrigins()).toContain('https://onandon.example')
  })
})

describe('webAppOrigin', () => {
  // Where a feed item or a calendar entry links to, which once the API is its
  // own deployment is not where the API is.
  it('is the first allowed origin, so that list’s order is the front end', () => {
    process.env.WEB_ORIGINS =
      'https://events.onandon.cc, https://preview.onandon.cc'
    expect(webAppOrigin()).toBe('https://events.onandon.cc')
  })

  it('is the deployment’s own origin while one host serves both', () => {
    process.env.APP_URL = 'https://onandon.example'
    expect(webAppOrigin()).toBe('https://onandon.example')
  })

  // The caller falls back to the request it is answering, which is the only
  // origin an unconfigured deployment can know.
  it('is undefined when nothing names a front end', () => {
    expect(webAppOrigin()).toBeUndefined()
  })

  it('is never the API’s origin once WEB_ORIGINS names the front end', () => {
    process.env.APP_URL = 'https://api-events.onandon.cc'
    process.env.WEB_ORIGINS = 'https://events.onandon.cc'
    expect(webAppOrigin()).toBe('https://events.onandon.cc')
  })
})

describe('the rest of the surface', () => {
  it("defaults the appview to Bluesky's public index", () => {
    expect(appviewUrl()).toBe(PUBLIC_APPVIEW_URL)
    process.env.ATPROTO_APPVIEW_URL = 'https://appview.example'
    expect(appviewUrl()).toBe('https://appview.example')
  })

  it('keeps the store key prefix overridable', () => {
    expect(redisKeyPrefix()).toBe('venue:v1')
    process.env.REDIS_KEY_PREFIX = 'other:v9'
    expect(redisKeyPrefix()).toBe('other:v9')
  })

  // A key set to whitespace is a misconfiguration, not a configuration: it
  // would build a PostHog client that silently drops every event.
  it('reads the PostHog pair the browser bundle already uses, trimmed', () => {
    expect(posthogServerConfig()).toEqual({
      key: undefined,
      host: undefined,
    })
    process.env.VITE_POSTHOG_KEY = ' phc_key '
    process.env.VITE_POSTHOG_HOST = '  '
    expect(posthogServerConfig()).toEqual({
      key: 'phc_key',
      host: undefined,
    })
  })
})
