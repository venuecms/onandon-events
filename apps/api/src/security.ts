import { SESSION_COOKIE_NAME } from '@onandon/events-core/auth/cookie'

// What a route says about who may call it. Every route declares one of these,
// including the public ones: an operation with no `security` inherits the
// document's default, and "inherits nothing" and "is deliberately open" read
// identically to a generated client. Stating it makes the open ones a choice.

/** The session cookie the viewer surface authenticates with. */
export const SESSION_SCHEME = SESSION_COOKIE_NAME

/** The bearer token `/api/cron/replay` is called with. */
export const CRON_SCHEME = 'cronSecret'

type SecurityRequirement = Record<string, Array<string>>

export const SECURITY_SCHEMES = {
  [SESSION_SCHEME]: {
    type: 'apiKey',
    in: 'cookie',
    name: SESSION_COOKIE_NAME,
    description:
      'The app session. It is set by `/oauth/callback` at the end of the ' +
      'atproto OAuth flow and cleared by `/v1/auth/logout`; there is no way ' +
      'to mint one directly, and no token auth yet.',
  },
  [CRON_SCHEME]: {
    type: 'http',
    scheme: 'bearer',
    // What this deployment does with `CRON_SECRET` unset is in
    // apps/api/README.md and stays there. The document is public, and a
    // sentence naming the unset-variable case is a prompt to go and try it on
    // an endpoint that drains the ingest firehose.
    description:
      "The deployment's `CRON_SECRET`. Only its scheduler holds one; there " +
      'is no way for a consumer to obtain it.',
  },
} as const

/** A route that refuses a caller with no session cookie. */
export const SESSION_REQUIRED: Array<SecurityRequirement> = [
  { [SESSION_SCHEME]: [] },
]

/**
 * A route that reads the cookie when one is there and answers as signed out
 * when it is not.
 *
 * The empty requirement beside the cookie is what says so — `[{}, {cookie}]`
 * is "either", where `[{cookie}]` would have a generated client demand a
 * session for a read that works without one.
 */
export const SESSION_OPTIONAL: Array<SecurityRequirement> = [
  {},
  { [SESSION_SCHEME]: [] },
]

/** Open to anyone. */
export const PUBLIC: Array<SecurityRequirement> = []

export const CRON_SECRET_REQUIRED: Array<SecurityRequirement> = [
  { [CRON_SCHEME]: [] },
]
