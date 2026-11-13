import * as z from 'zod'
import { sanitizeReturnTo } from './primitives.ts'
import { coerced } from './schema.ts'

/** What the app knows about the signed-in account. */
export const sessionUserSchema = z
  .object({
    did: z.string(),
    handle: z.string(),
    displayName: z.string().optional(),
    avatarUrl: z.string().optional(),
  })
  .meta({
    id: 'SessionUser',
    example: { did: 'did:plc:abc123', handle: 'viewer.bsky.social' },
  })

export type SessionUser = z.infer<typeof sessionUserSchema>

/**
 * Error codes shared between the login endpoint, the callback redirect, and
 * the login UI.
 *
 * `resolve-failed` means the handle itself did not resolve — the only case
 * where telling the user to check their spelling is honest. `unavailable`
 * covers everything on our side of the flow (identity resolution down, the
 * authorization server rejecting our client, the session store unreachable)
 * and is only used for failures before the user's account is ever reached.
 * `start-failed` is the opposite end: the account exists (or the app cannot
 * tell, as with a DID) but will not start a session, so promising that
 * waiting or re-typing will help would be false.
 */
export const loginErrorCodeSchema = z
  .enum([
    'invalid-handle',
    'resolve-failed',
    'unavailable',
    'start-failed',
    'oauth',
  ])
  .meta({ id: 'LoginErrorCode' })

export type LoginErrorCode = z.infer<typeof loginErrorCodeSchema>

export const startLoginResultSchema = z
  .union([
    z.object({ ok: z.literal(true), url: z.string() }),
    z.object({
      ok: z.literal(false),
      error: loginErrorCodeSchema.exclude(['oauth']),
    }),
  ])
  .meta({ id: 'StartLoginResult' })

export type StartLoginResult = z.infer<typeof startLoginResultSchema>

export const loginInputSchema = z
  .object({ handle: z.string(), returnTo: z.string().optional() })
  .meta({
    id: 'LoginInput',
    example: { handle: 'viewer.bsky.social', returnTo: '/events' },
  })

export type LoginInput = z.infer<typeof loginInputSchema>

// The handle is passed through untrimmed: resolution owns what a handle may
// look like, and silently editing what the viewer typed would change which
// account a near-miss resolves to. An unusable returnTo degrades to the
// default landing rather than failing the sign-in over a value the user never
// typed.
export const loginInputInputSchema = coerced(
  (data) => ({
    handle: data.handle,
    returnTo: sanitizeReturnTo(data.returnTo),
  }),
  loginInputSchema,
)
