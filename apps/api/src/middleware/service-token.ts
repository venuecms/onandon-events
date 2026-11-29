import { createMiddleware } from 'hono/factory'
import { serviceToken } from '@onandon/events-core/config'
import {
  addressValue,
  clientAddress,
} from '@onandon/events-core/http/client-address'
import { tokenEquals } from '@onandon/events-core/http/bearer-auth'
import type { ApiEnv } from '../types.ts'

// Which caller this is, for the limiter next door — and for nothing else. The
// token authorizes no route and must never be made to: in the deployed
// arrangement the browser reaches this service through a rewrite that forwards
// its own headers, so a secret the front end's server holds cannot travel on a
// browser call at all, and one inlined in the client bundle would not be a
// secret. Authorization stays the cookie session, each route's `security`, the
// CSRF origin check and CORS.
//
// The one thing it buys is attribution: a render arrives from the front end's
// own server, so the address the proxy reports is that server's, and every
// viewer's renders would otherwise count into one bucket. A token-bearing
// request is therefore the only one whose forwarded address is believed.
//
// Its own header rather than `Authorization`, which already carries the cron
// bearer and is where token auth would arrive: two meanings on one header is
// how a cron secret ends up being accepted as a service token.

/** Header the front end's server presents the shared secret on. */
export const SERVICE_TOKEN_HEADER = 'x-service-token'

/** Header a trusted caller names the viewer's own address on. */
export const CLIENT_ADDRESS_HEADER = 'x-client-address'

let warnedAboutMissingToken = false
let warnedAboutWrongToken = false

export function serviceTokenMiddleware(
  configured: () => string | undefined = serviceToken,
) {
  return createMiddleware<ApiEnv>(async (c, next) => {
    const expected = configured()
    // Unset is a working deployment with a coarser limiter, and the cost is
    // invisible from the outside: with the front end's renders unidentified,
    // every anonymous one of them counts against the address it left from, so
    // one budget covers the whole site's server-rendered traffic.
    if (expected === undefined && !warnedAboutMissingToken) {
      warnedAboutMissingToken = true
      console.warn(
        'SERVICE_TOKEN is unset: the front end’s renders are rate-limited as one caller',
      )
    }
    const presented = c.req.header(SERVICE_TOKEN_HEADER)
    // Both checked for presence before the compare: an unset variable beside
    // an absent header is two undefineds, and an equality that read those as
    // a match would make every caller the service hop.
    const serviceHop =
      expected !== undefined &&
      presented !== undefined &&
      tokenEquals(presented, expected)

    // A token that was presented and did not match is the misconfiguration
    // worth saying out loud: the two projects disagree, every render is
    // counted against the front end's one egress address, and nothing else
    // about the deployment looks wrong. Once per process, because the same
    // line from an attacker probing the header would otherwise be the flood.
    if (!serviceHop && presented !== undefined && !warnedAboutWrongToken) {
      warnedAboutWrongToken = true
      console.warn(
        'a request presented a SERVICE_TOKEN that does not match this deployment’s',
      )
    }

    // Not put on `c.var`: nothing downstream has any business branching on
    // "this came from our own front end", and a variable saying so is an
    // invitation to use it as the authorization signal this is not.
    //
    // A trusted hop's own address is never the answer, even when it forwards
    // none: it is the front end's egress address, shared by every render the
    // deployment makes, so falling back to it would put every anonymous render
    // in one bucket and throttle the whole site. No forwarded address on a
    // trusted hop means unattributable, which the limiter skips instead.
    c.set(
      'clientAddress',
      serviceHop
        ? addressValue(c.req.header(CLIENT_ADDRESS_HEADER))
        : clientAddress(c.req.raw),
    )

    await next()
  })
}
