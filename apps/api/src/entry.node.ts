import { serve } from '@hono/node-server'
import { loadLocalEnv } from './env.ts'

// Nothing platform-specific may be reached from here (`src/deploy/boundary.test.ts`).
// The app is imported dynamically: core snapshots DATABASE_URL at module scope, so a static
// import would read it before `.env` is loaded.

const DEFAULT_PORT = 3001

const loaded = loadLocalEnv()
if (loaded.length > 0) console.info(`loaded ${loaded.join(', ')}`)

// Set-but-empty means unset: `Number('')` is 0, which node binds as any free port.
const configuredPort = process.env.PORT?.trim()
const port = configuredPort ? Number(configuredPort) : DEFAULT_PORT
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`PORT is not a port number: ${configuredPort}`)
}

const { createApp } = await import('./app.ts')
const { withForwardedProto } = await import('./forwarded.ts')
const { warmBackends } = await import('@onandon/events-core/warmup')

const app = createApp()
warmBackends()
// A host's own TLS-terminating proxy hands this plain http too.
const fetch: typeof app.fetch = (request, env, executionCtx) =>
  app.fetch(withForwardedProto(request), env, executionCtx)

serve({ fetch, port }, (info) => {
  console.info(`api listening on http://localhost:${info.port}`)
})
