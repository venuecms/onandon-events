import { SESSION_COOKIE_NAME } from '@onandon/events-core/auth/cookie'

// Every route declares one, public ones included: no `security` inherits the document default, so open must be stated.

export const SESSION_SCHEME = SESSION_COOKIE_NAME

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
    // The unset-`CRON_SECRET` behaviour stays out of this public document: it would invite trying the route.
    description:
      "The deployment's `CRON_SECRET`. Only its scheduler holds one; there " +
      'is no way for a consumer to obtain it.',
  },
} as const

export const SESSION_REQUIRED: Array<SecurityRequirement> = [
  { [SESSION_SCHEME]: [] },
]

/** `[{}, {cookie}]` means either; `[{cookie}]` alone would make a generated client demand a session. */
export const SESSION_OPTIONAL: Array<SecurityRequirement> = [
  {},
  { [SESSION_SCHEME]: [] },
]

export const PUBLIC: Array<SecurityRequirement> = []

export const CRON_SECRET_REQUIRED: Array<SecurityRequirement> = [
  { [CRON_SCHEME]: [] },
]
