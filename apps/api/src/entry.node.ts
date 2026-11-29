import { serve } from '@hono/node-server'
import { loadLocalEnv } from './env.ts'

// Plain Node: local dev, and any host that runs this service as a process.
// What `pnpm bundle` bundles. Nothing platform-specific may be imported from
// here or from anything it reaches — `src/deploy/` is where that lives, and
// `src/deploy/boundary.test.ts` is what holds the line.
//
// The app is imported dynamically, and that is load-bearing: static imports
// are evaluated before any of this file's body runs, and core modules that
// snapshot a variable at module scope — `db/client.ts` reads `DATABASE_URL`
// there — would read it before the `.env` is in `process.env`. The service
// then boots healthy-looking with no database at all.

const DEFAULT_PORT = 3001

const loaded = loadLocalEnv()
if (loaded.length > 0) console.info(`loaded ${loaded.join(', ')}`)

// `Number('')` is 0, and node binds 0 as "any free port" — so a set-but-empty
// PORT has to mean unset rather than reach the check at all.
const configuredPort = process.env.PORT?.trim()
const port = configuredPort ? Number(configuredPort) : DEFAULT_PORT
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`PORT is not a port number: ${configuredPort}`)
}

const { createApp } = await import('./app.ts')
const { withForwardedProto } = await import('./forwarded.ts')

const app = createApp()
// Corrected here too, not only in the deployed adapter: a host that runs this
// as a process puts its own TLS-terminating proxy in front of it, and the
// request this sees is then the same plain http one.
const fetch: typeof app.fetch = (request, env, executionCtx) =>
  app.fetch(withForwardedProto(request), env, executionCtx)

serve({ fetch, port }, (info) => {
  console.info(`api listening on http://localhost:${info.port}`)
})
