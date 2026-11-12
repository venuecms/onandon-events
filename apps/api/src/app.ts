import { Hono } from 'hono'

// The Hono service that will host the whole API surface. A placeholder until
// VEN-1111 gives it middleware, env loading, error mapping and its Node and
// Vercel entries; the routes themselves land in VEN-1112 through VEN-1114.
//
// A factory rather than a module-level app: the entries need to build one
// after reading config, and a test needs one that outlives no other test.
export function createApp(): Hono {
  const app = new Hono()

  app.get('/health', (c) => c.json({ status: 'ok' }))

  return app
}
