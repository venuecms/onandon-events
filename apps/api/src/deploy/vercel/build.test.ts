import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildConfig,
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
    await writeBuildOutput({ outputDir: dir, log: () => {} })
  }, 60_000)

  afterAll(() => {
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
