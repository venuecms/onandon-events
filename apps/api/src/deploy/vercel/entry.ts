import { getRequestListener } from '@hono/node-server'
import { createApp } from '../../app.ts'
import { withForwardedProto } from '../../forwarded.ts'

// No `.env` is loaded: a file in the image must not outrank the deployment's environment.
// The edge terminates TLS, so without `withForwardedProto` every derived URL says `http://`.
const app = createApp()

export default getRequestListener((request) =>
  app.fetch(withForwardedProto(request)),
)
