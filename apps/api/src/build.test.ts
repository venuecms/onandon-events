import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bundle, esbuildTarget } from './build.ts'

// The bundle is what deploys, so the bundle is what gets run here: a build
// that emits is not a build that boots. The one fatal bug this service has
// shipped was an entry point importing a path that did not exist in the
// artifact, and nothing short of starting it would have caught that.

/** A connection that refuses at once, so the probe answers immediately. */
const DEAD_DATABASE = 'postgresql://postgres:secret@127.0.0.1:1/postgres'

interface Server {
  readonly origin: string
  readonly stop: () => void
}

/**
 * A port nothing is listening on. `PORT=0` is not an option: the entry
 * rejects it, because a set-but-empty variable is `Number('') === 0` and
 * binding "any free port" is not what an operator who set it meant.
 */
async function freePort(): Promise<number> {
  const probe = createServer()
  const port = await new Promise<number>((resolve, reject) => {
    probe.on('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      if (address === null || typeof address === 'string') {
        reject(new Error('the probe did not bind a port'))
        return
      }
      resolve(address.port)
    })
  })
  await new Promise((done) => probe.close(done))
  return port
}

/** Boot the bundle as a host would: `node <file>`, and nothing else. */
function boot(file: string, cwd: string, port: number): Promise<Server> {
  const child = spawn(process.execPath, [file], {
    cwd,
    // A fresh environment, never this process's: vitest's own DATABASE_URL
    // would answer the question the `.env` is there to answer.
    env: { PATH: process.env.PATH, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  return new Promise<Server>((resolve, reject) => {
    const giveUp = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`the bundle never listened. Output:\n${log}`))
    }, 20_000)
    const read = (chunk: Buffer) => {
      log += chunk.toString()
      const listening = /listening on (http:\/\/localhost:\d+)/.exec(log)
      if (!listening) return
      clearTimeout(giveUp)
      resolve({
        origin: listening[1],
        stop: () => {
          child.kill('SIGKILL')
        },
      })
    }
    child.stdout.on('data', read)
    child.stderr.on('data', read)
    child.on('exit', (code) => {
      clearTimeout(giveUp)
      reject(new Error(`the bundle exited with ${code}. Output:\n${log}`))
    })
  })
}

describe('esbuildTarget', () => {
  it('is the major of the node that will run the bundle', () => {
    expect(esbuildTarget('v22.14.0')).toBe('node22')
    expect(esbuildTarget('24.0.0')).toBe('node24')
  })

  it('refuses a version it cannot read rather than guessing one', () => {
    expect(() => esbuildTarget('latest')).toThrow(/Node major/)
  })
})

describe('the bundled server', () => {
  let dir: string
  let server: Server | undefined

  /** The booted server, or the reason the assertions below cannot run. */
  function running(): Server {
    if (server === undefined) throw new Error('the bundle never booted')
    return server
  }

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'api-bundle-'))
    const outfile = join(dir, 'server.mjs')
    await bundle({ outfile })

    // Read by the bundle at boot, and the whole point of the assertions
    // below: core snapshots `DATABASE_URL` at module scope, so a bundle that
    // evaluated the app before this file was loaded would report the variable
    // as unset while it sits right there.
    writeFileSync(join(dir, '.env'), `DATABASE_URL=${DEAD_DATABASE}\n`)

    server = await boot(outfile, dir, await freePort())
  }, 60_000)

  afterAll(() => {
    server?.stop()
    rmSync(dir, { recursive: true, force: true })
  })

  it('serves the document, so the whole router survived bundling', async () => {
    const res = await fetch(`${running().origin}/openapi.json`)
    const document = (await res.json()) as { openapi?: string }

    expect(res.status).toBe(200)
    expect(document.openapi).toMatch(/^3\.1/)
  })

  it('reads the .env before it builds the app', async () => {
    const res = await fetch(`${running().origin}/healthz`)
    const health = (await res.json()) as {
      checks: { db: { detail?: string } }
    }

    // It cannot reach that database — nothing listens on port 1 — and that is
    // the point: it tried, which means it read the URL.
    expect(health.checks.db.detail).toBe('did not answer')
  })

  it('answers a path it does not serve rather than crashing', async () => {
    const res = await fetch(`${running().origin}/nothing-here`)

    expect(res.status).toBe(404)
  })
})

describe('a bundle whose environment is unset', () => {
  it('reports the database as unconfigured, so the guard above is not vacuous', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'api-bundle-bare-'))
    try {
      const outfile = join(dir, 'server.mjs')
      await bundle({ outfile })
      const server = await boot(outfile, dir, await freePort())
      try {
        const res = await fetch(`${server.origin}/healthz`)
        const health = (await res.json()) as {
          checks: { db: { detail?: string } }
        }

        expect(health.checks.db.detail).toBe('DATABASE_URL is not configured')
      } finally {
        server.stop()
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
