import { createRoute, z } from '@hono/zod-openapi'
import {
  loginInputInputSchema,
  sessionUserSchema,
  startLoginResultSchema,
} from '@onandon/events-contracts'
import { startLogin } from '@onandon/events-core/auth/login'
import { logout } from '@onandon/events-core/auth/logout'
import { localeFromRequest } from '@onandon/events-core/i18n/detect'
import { SUPPORTED_LOCALES } from '@onandon/events-core/i18n/locales'
import { noStore } from '../cache-policy.ts'
import { LOGIN_EXAMPLE } from '../examples.ts'
import {
  BAD_REQUEST_PROBLEM,
  CSRF_PROBLEM,
  RATE_LIMIT_PROBLEM,
  VIEWER_TAG,
  json,
  jsonBody,
} from './viewer-route.ts'
import { PUBLIC, SESSION_OPTIONAL } from '../security.ts'
import type { OpenAPIHono } from '@hono/zod-openapi'
import type { ApiEnv } from '../types.ts'

const sessionStateSchema = z
  .object({ active: z.boolean() })
  .meta({ id: 'SessionState' })

const localeSchema = z
  .object({ locale: z.enum(SUPPORTED_LOCALES) })
  .meta({ id: 'ViewerLocale' })

export const loginRoute = createRoute({
  method: 'post',
  path: '/v1/auth/login',
  tags: [VIEWER_TAG],
  security: PUBLIC,
  summary: 'Start the atproto OAuth flow for a handle or DID',
  middleware: [noStore()],
  request: { body: jsonBody(loginInputInputSchema, LOGIN_EXAMPLE) },
  responses: {
    ...RATE_LIMIT_PROBLEM,
    ...CSRF_PROBLEM,
    // No 401. Starting a sign-in cannot require one, and `startLogin` reports
    // a handle it could not resolve inside its own result rather than failing.
    ...BAD_REQUEST_PROBLEM,
    200: json(
      'The authorization URL to send the browser to, or why we could not mint one',
      startLoginResultSchema,
    ),
  },
})

export const logoutRoute = createRoute({
  method: 'post',
  path: '/v1/auth/logout',
  tags: [VIEWER_TAG],
  security: SESSION_OPTIONAL,
  summary: 'End the app session and revoke the atproto grant',
  middleware: [noStore()],
  responses: {
    ...RATE_LIMIT_PROBLEM,
    ...CSRF_PROBLEM,
    204: { description: 'Signed out; the response clears the session cookie' },
  },
})

export const sessionRoute = createRoute({
  method: 'get',
  path: '/v1/auth/session',
  tags: [VIEWER_TAG],
  security: SESSION_OPTIONAL,
  summary: 'Whether the viewer holds a working atproto grant',
  middleware: [noStore()],
  responses: {
    ...RATE_LIMIT_PROBLEM,
    200: json('The strict answer, not the cookie', sessionStateSchema),
  },
})

export const viewerRoute = createRoute({
  method: 'get',
  path: '/v1/viewer',
  tags: [VIEWER_TAG],
  security: SESSION_OPTIONAL,
  summary: 'Who the app session says the viewer is',
  middleware: [noStore()],
  responses: {
    ...RATE_LIMIT_PROBLEM,
    200: json(
      'The signed-in account, or null when there is none',
      sessionUserSchema.nullable(),
    ),
  },
})

export const localeRoute = createRoute({
  method: 'get',
  path: '/v1/viewer/locale',
  tags: [VIEWER_TAG],
  // Not SESSION_OPTIONAL: the handler reads the locale off the headers and
  // never touches the session, so there is no cookie for a caller to send, and
  // with no request schema there is no 400 either. It still may not be cached
  // publicly — it varies by viewer — which is a different question from who
  // may call it.
  security: PUBLIC,
  summary: 'The language for this request, from its cookie and Accept-Language',
  middleware: [noStore()],
  responses: {
    ...RATE_LIMIT_PROBLEM,
    200: json('The resolved locale', localeSchema),
  },
})

/**
 * The two session reads are deliberately asymmetric, and apps/web's header and
 * login page have always depended on it: `/v1/viewer` is the cheap cookie→KV
 * read, so it can lag a grant that has just died, while `/v1/auth/session`
 * restores the grant. The strict answer is what the login page gates on — a
 * cookie whose grant is dead must not redirect the viewer away from the one
 * page that can repair it.
 */
export function registerAuthRoutes(app: OpenAPIHono<ApiEnv>): void {
  app.openapi(loginRoute, async (c) => {
    const { handle, returnTo } = c.req.valid('json')
    return c.json(await startLogin(handle, returnTo), 200)
  })

  app.openapi(logoutRoute, async (c) => {
    const { setCookie } = await logout(c.req.raw)
    if (setCookie) c.header('set-cookie', setCookie)
    return c.body(null, 204)
  })

  app.openapi(sessionRoute, async (c) =>
    c.json({ active: (await c.var.viewerOrThrow()) !== null }, 200),
  )

  app.openapi(viewerRoute, async (c) => c.json(await c.var.viewerUser(), 200))

  // No session read at all — the locale is off the headers — so this one
  // answers the same whether or not a viewer is signed in. It still may not be
  // cached publicly: it varies by viewer, and a shared entry would hand one
  // viewer's language to everyone behind the same edge node.
  app.openapi(localeRoute, (c) =>
    c.json({ locale: localeFromRequest(c.req.raw) }, 200),
  )
}
