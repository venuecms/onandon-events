import { serve } from '@hono/node-server'
import { loadLocalEnv } from './env.ts'

// Plain Node, for local dev and for anyone hosting this service somewhere
// that is not Vercel. Nothing Vercel-specific may be imported from here or
// from anything it reaches; `entry.vercel.ts` is the only file that knows.
//
// The app is imported dynamically, and that is load-bearing: static imports
// are evaluated before any of this file's body runs, and core modules that
// snapshot a variable at module scope — `db/client.ts` reads `DATABASE_URL`
// there — would read it before the `.env` is in `process.env`. The service
// then boots healthy-looking with no database at all.

const DEFAULT_PORT = 3001

const loaded = loadLocalEnv()
if (loaded.length > 0) console.info(`loaded ${loaded.join(', ')}`)

const port = Number(process.env.PORT ?? DEFAULT_PORT)
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error(`PORT is not a port number: ${process.env.PORT}`)
}

const { createApp } = await import('./app.ts')

serve({ fetch: createApp().fetch, port }, (info) => {
  console.info(`api listening on http://localhost:${info.port}`)
})
