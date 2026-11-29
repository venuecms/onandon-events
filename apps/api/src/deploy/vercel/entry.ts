import { getRequestListener } from '@hono/node-server'
import { createApp } from '../../app.ts'
import { withForwardedProto } from '../../forwarded.ts'

// The function Vercel runs, and one of the two files in this service that know
// the platform exists. The app it serves is the same app `entry.node.ts`
// serves, through the same adapter, so a request looks identical on either.
//
// A Node request listener because that is what the `Nodejs` launcher declared
// in `.vc-config.json` calls. No `.env` is loaded: the platform populates the
// environment before the process starts, and reading a file committed into the
// image would let it outrank the deployment's own config.
//
// The listener builds the request from the socket, which here is the plain
// http one the edge opens after terminating TLS — hence `withForwardedProto`,
// without which every published URL this service derives from a request says
// `http://`.
const app = createApp()

export default getRequestListener((request) =>
  app.fetch(withForwardedProto(request)),
)
