import { getRequestListener } from '@hono/node-server'
import { setKeepAliveScheduler } from '@onandon/events-core/utils'
import { warmBackends } from '@onandon/events-core/warmup'
import { createApp } from '../../app.ts'
import { withForwardedProto } from '../../forwarded.ts'

// No `.env` is loaded: a file in the image must not outrank the deployment's environment.
// The edge terminates TLS, so without `withForwardedProto` every derived URL says `http://`.
const app = createApp()

// The runtime may suspend this instance the moment a response is sent, which
// would freeze background cache refreshes mid-flight; waitUntil holds it open
// until they settle. Read per call: the context exists only inside a request.
type VercelRequestContext = {
  get?: () => { waitUntil?: (promise: Promise<unknown>) => void } | undefined
}
const REQUEST_CONTEXT = Symbol.for('@vercel/request-context')
setKeepAliveScheduler((promise) => {
  const holder = globalThis as Record<symbol, VercelRequestContext | undefined>
  holder[REQUEST_CONTEXT]?.get?.()?.waitUntil?.(promise)
})

// At module scope: a cold start's handshakes overlap its first request.
warmBackends()

export default getRequestListener((request) =>
  app.fetch(withForwardedProto(request)),
)
