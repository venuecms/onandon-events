import * as z from 'zod'
import { sanitizeReturnTo } from './primitives.ts'
import { coerced } from './schema.ts'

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
 * `resolve-failed`: the handle did not resolve (the only case to blame spelling).
 * `unavailable`: our side failed before reaching the account.
 * `start-failed`: the account exists but will not start a session.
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

// The handle stays untrimmed: editing it could change which account a near-miss
// resolves to. A bad returnTo degrades to the default rather than failing.
export const loginInputInputSchema = coerced(
  (data) => ({
    handle: data.handle,
    returnTo: sanitizeReturnTo(data.returnTo),
  }),
  loginInputSchema,
)
