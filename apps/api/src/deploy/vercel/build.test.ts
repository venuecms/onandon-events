import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  buildConfig,
  planRegions,
  CRON_FUNCTION,
  FUNCTION,
  functionConfig,
  planRuntime,
  REPLAY_MAX_DURATION_SECONDS,
  runtimeTarget,
  writeBuildOutput,
} from './build.ts'
import type { RequestListener } from 'node:http'

describe('planRuntime', () => {
  it('asks for the runtime matching the node the build ran on', () => {
    expect(planRuntime('v22.14.0')).toBe('nodejs22.x')
    expect(planRuntime('v24.2.0')).toBe('nodejs24.x')
  })

  it('rounds an odd major up, since only even ones are runtimes', () => {
    expect(planRuntime('v23.0.0')).toBe('nodejs24.x')
  })

  it('asks for the newest it knows rather than one that does not exist', () => {
    expect(planRuntime('v30.0.0')).toBe('nodejs26.x')
  })

  it('refuses a node too old to have run this build', () => {
    expect(() => planRuntime('v20.11.0')).toThrow(/Node.js Version/)
  })

  it('refuses a version it cannot read rather than guessing one', () => {
    expect(() => planRuntime('whatever')).toThrow(/Node major/)
  })
})

describe('runtimeTarget', () => {
  it('is the runtime the functions ask for, as esbuild spells it', () => {
    expect(runtimeTarget('nodejs22.x')).toBe('node22')
    expect(runtimeTarget('nodejs26.x')).toBe('node26')
  })
})

describe('functionConfig', () => {
  it('names the file the build writes beside it', () => {
    expect(functionConfig('nodejs22.x').handler).toBe('index.mjs')
  })

  it('carries no duration unless one is asked for', () => {
    expect('maxDuration' in functionConfig('nodejs22.x')).toBe(false)
    expect(functionConfig('nodejs22.x', 300).maxDuration).toBe(300)
  })

  it('carries regions only when the deployment pins them', () => {
    expect('regions' in functionConfig('nodejs22.x')).toBe(false)
    expect(functionConfig('nodejs22.x', undefined, ['arn1']).regions).toEqual([
      'arn1',
    ])
  })
})

describe('planRegions', () => {
  it('reads a comma-separated list, however spaced', () => {
    expect(planRegions('arn1')).toEqual(['arn1'])
    expect(planRegions('arn1, fra1')).toEqual(['arn1', 'fra1'])
  })

  it('reads unset and blank alike as no pin', () => {
    expect(planRegions(undefined)).toBeUndefined()
    expect(planRegions('')).toBeUndefined()
    expect(planRegions(' , ')).toBeUndefined()
  })

  it('fails the build on anything that is not a region id', () => {
    expect(() => planRegions('arn1 fra1')).toThrow('FUNCTION_REGIONS')
    expect(() => planRegions('Stockholm')).toThrow('FUNCTION_REGIONS')
  })
})

describe('buildConfig', () => {
  it('prefers a deployed function over the catch-all', () => {
    const [first, ...rest] = buildConfig().routes

    expect(first).toEqual({ handle: 'filesystem' })
    expect(rest).toEqual([{ src: '/(.*)', dest: `/${FUNCTION}` }])
  })
})

describe('the output a deploy reads', () => {
  let dir: string
  const read = (...parts: Array<string>) =>
    readFileSync(join(dir, ...parts), 'utf8')
  const config = (fn: string) =>
    JSON.parse(read('functions', `${fn}.func`, '.vc-config.json')) as Record<
      string,
      unknown
    >

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'api-vercel-'))
    // Importing the bundle runs its module-scope warmup, which must not dial
    // whatever backends this shell happens to name.
    vi.stubEnv('REDIS_URL', undefined)
    vi.stubEnv('DATABASE_URL', undefined)
    vi.stubEnv('FUNCTION_REGIONS', undefined)
    await writeBuildOutput({ outputDir: dir, log: () => {} })
  }, 60_000)

  afterAll(() => {
    vi.unstubAllEnvs()
    rmSync(dir, { recursive: true, force: true })
  })

  it('declares the version the platform looks for', () => {
    expect(JSON.parse(read('config.json'))).toEqual(buildConfig())
  })

  it('publishes an empty static directory', () => {
    expect(readdirSync(join(dir, 'static'))).toEqual([])
  })

  it('writes the handler each config names', () => {
    for (const fn of [FUNCTION, CRON_FUNCTION]) {
      expect(
        read('functions', `${fn}.func`, 'index.mjs').length,
      ).toBeGreaterThan(1_000)
      expect(config(fn).handler).toBe('index.mjs')
      expect(config(fn).launcherType).toBe('Nodejs')
    }
  })

  it('gives the replay its own duration and nothing else one', () => {
    expect(config(CRON_FUNCTION).maxDuration).toBe(REPLAY_MAX_DURATION_SECONDS)
    expect('maxDuration' in config(FUNCTION)).toBe(false)
  })

  it('pins no region unless the deployment asks for one', () => {
    expect('regions' in config(FUNCTION)).toBe(false)
    expect('regions' in config(CRON_FUNCTION)).toBe(false)
  })

  it('deploys the same bytes to both, not a link to one', () => {
    expect(read('functions', `${CRON_FUNCTION}.func`, 'index.mjs')).toBe(
      read('functions', `${FUNCTION}.func`, 'index.mjs'),
    )
  })

  it('exports a request listener, which is what the launcher calls', async () => {
    const bundle = (await import(
      resolve(dir, `functions/${FUNCTION}.func/index.mjs`)
    )) as { default: RequestListener }

    expect(typeof bundle.default).toBe('function')

    const server = createServer(bundle.default)
    await new Promise((listening) =>
      server.listen(0, '127.0.0.1', listening as () => void),
    )
    try {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        throw new Error('the server did not bind a port')
      }
      const res = await fetch(`http://127.0.0.1:${address.port}/openapi.json`)
      const document = (await res.json()) as { openapi?: string }

      expect(res.status).toBe(200)
      expect(document.openapi).toMatch(/^3\.1/)
    } finally {
      await new Promise((closed) => server.close(closed))
    }
  })
})

describe('a deployment that pins its region (VEN-1186)', () => {
  let dir: string

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'api-vercel-regions-'))
    vi.stubEnv('FUNCTION_REGIONS', 'arn1')
    await writeBuildOutput({ outputDir: dir, log: () => {} })
  }, 60_000)

  afterAll(() => {
    vi.unstubAllEnvs()
    rmSync(dir, { recursive: true, force: true })
  })

  it('pins both functions beside the data stores', () => {
    for (const fn of [FUNCTION, CRON_FUNCTION]) {
      const config = JSON.parse(
        readFileSync(
          join(dir, 'functions', `${fn}.func`, '.vc-config.json'),
          'utf8',
        ),
      ) as Record<string, unknown>
      expect(config.regions).toEqual(['arn1'])
    }
  })
})
