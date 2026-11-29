import { getRequestListener } from '@hono/node-server'
import { warmBackends } from '@onandon/events-core/warmup'
import { createApp } from '../../app.ts'
import { withForwardedProto } from '../../forwarded.ts'

// No `.env` is loaded: a file in the image must not outrank the deployment's environment.
// The edge terminates TLS, so without `withForwardedProto` every derived URL says `http://`.
const app = createApp()

// At module scope: a cold start's handshakes overlap its first request.
warmBackends()

export default getRequestListener((request) =>
  app.fetch(withForwardedProto(request)),
)
