import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  startSupabaseStack,
  stopSupabaseStack,
} from '../test/supabase-stack.ts'
import type { SupabaseStack } from '../test/supabase-stack.ts'

const REPO_ROOT = resolve(import.meta.dirname, '../../../..')

type Delivery = { method: string; url: string; authorization?: string }

let stack: SupabaseStack
let db: Client

async function putSecret(name: string, value: string): Promise<void> {
  await db.query(`delete from vault.secrets where name = $1`, [name])
  await db.query(`select vault.create_secret($1, $2)`, [value, name])
}

const clearSecrets = () =>
  db.query(
    `delete from vault.secrets where name in ('ingest_api_origin', 'ingest_cron_secret')`,
  )

async function standInApi(
  deliveries: Array<Delivery>,
): Promise<{ origin: string; close: () => void }> {
  const api = createServer((request, response) => {
    deliveries.push({
      method: request.method ?? '',
      url: request.url ?? '',
      authorization: request.headers.authorization,
    })
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end('{"replayed":0}')
  })
  await new Promise<void>((ready) => api.listen(0, '127.0.0.1', ready))
  const address = api.address()
  if (address === null || typeof address === 'string') {
    throw new Error('the stand-in API did not get a port')
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => api.close(),
  }
}

async function waitForDelivery(deliveries: Array<Delivery>): Promise<void> {
  const deadline = Date.now() + 110_000
  while (deliveries.length === 0 && Date.now() < deadline) {
    await new Promise((wait) => setTimeout(wait, 1_000))
  }
}

describe('the ingest schedule on a real supabase', () => {
  beforeAll(async () => {
    stack = startSupabaseStack()
    db = new Client({ connectionString: stack.databaseUrl })
    await db.connect()
  })

  afterAll(async () => {
    // `finally`: a failed beforeAll leaves `db` unassigned, and a throw here would skip the stack-stop.
    try {
      await db.end()
    } finally {
      stopSupabaseStack()
    }
  })

  it('runs as host processes, needing no container engine', () => {
    expect(stack.runtime).toBe('native')
  })

  it('is the Postgres major version config.toml claims', async () => {
    const config = readFileSync(
      resolve(REPO_ROOT, 'supabase/config.toml'),
      'utf8',
    )
    const declared = /^major_version = (\d+)$/m.exec(config)?.[1]

    const { rows } = await db.query<{ major: string }>(
      `select split_part(current_setting('server_version'), '.', 1) as major`,
    )

    expect(rows[0].major).toBe(declared)
  })

  it('has the extensions the schedule needs', async () => {
    const { rows } = await db.query<{ extname: string }>(
      `select extname from pg_extension
       where extname in ('pg_cron', 'pg_net', 'supabase_vault') order by extname`,
    )

    expect(rows.map((row) => row.extname)).toEqual([
      'pg_cron',
      'pg_net',
      'supabase_vault',
    ])
  })

  it('schedules the replay once, every five minutes', async () => {
    const { rows } = await db.query<{
      jobname: string
      schedule: string
      command: string
      active: boolean
    }>(
      `select jobname, schedule, command, active from cron.job order by jobname`,
    )

    expect(rows).toEqual([
      {
        jobname: 'ingest-replay',
        schedule: '*/5 * * * *',
        command: 'select ops.trigger_ingest_replay()',
        active: true,
      },
    ])
  })

  it('fails the job, loudly, until the vault secrets exist', async () => {
    await clearSecrets()
    await expect(
      db.query(`select ops.trigger_ingest_replay()`),
    ).rejects.toThrow(/ingest_api_origin is unset/)

    await putSecret('ingest_api_origin', 'https://api.example')

    await expect(
      db.query(`select ops.trigger_ingest_replay()`),
    ).rejects.toThrow(/ingest_cron_secret is unset/)
  })

  it('calls the route whether or not the origin ends in a slash', async () => {
    const delivered: Array<Delivery> = []
    const api = await standInApi(delivered)

    try {
      await putSecret('ingest_api_origin', `${api.origin}/`)
      await putSecret('ingest_cron_secret', 'cron-secret-under-test')
      await db.query(`select ops.trigger_ingest_replay()`)
      await waitForDelivery(delivered)

      expect(delivered.map((request) => request.url)).toEqual([
        '/api/cron/replay',
      ])
    } finally {
      api.close()
    }
  })

  it('calls the replay route with the bearer token when pg_cron runs it', async () => {
    const delivered: Array<Delivery> = []
    const api = await standInApi(delivered)

    try {
      await putSecret('ingest_api_origin', api.origin)
      await putSecret('ingest_cron_secret', 'cron-secret-under-test')

      const { rows } = await db.query<{ command: string }>(
        `select command from cron.job where jobname = 'ingest-replay'`,
      )
      await db.query(`select cron.schedule('ingest-replay', '* * * * *', $1)`, [
        rows[0].command,
      ])

      await waitForDelivery(delivered)

      expect(delivered).toEqual([
        {
          method: 'GET',
          url: '/api/cron/replay',
          authorization: 'Bearer cron-secret-under-test',
        },
      ])

      const runs = await db.query<{ status: string }>(
        `select d.status from cron.job_run_details d
         join cron.job j on j.jobid = d.jobid where j.jobname = 'ingest-replay'`,
      )
      expect(runs.rows.map((run) => run.status)).toContain('succeeded')
    } finally {
      api.close()
    }
  })
})
