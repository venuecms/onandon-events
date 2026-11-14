import { Hono } from 'hono'

// The Hono service that will host the whole API surface. A placeholder until
// VEN-1111 gives it middleware, env loading, error mapping and its Node and
// Vercel entries; the routes themselves land in VEN-1112 through VEN-1114.
//
// A factory rather than a module-level app: the entries need to build one
// after reading config, and a test needs one that outlives no other test.
//
// Routes are chained and the return type left inferred, which is what carries
// the route shape into `hc<typeof createApp>` for the client in VEN-1116; an
// explicit `: Hono` erases it.
export function createApp() {
  return new Hono().get('/health', (c) => c.json({ status: 'ok' }))
}
