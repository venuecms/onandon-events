import '@tanstack/react-start/server-only'
import { randomBytes } from 'node:crypto'
import type { AuthKv } from '#/lib/auth/kv'
import { environmentKey } from '@atoll/core/redis'

// The app's own session record, keyed by the random sid in the browser
// cookie. Distinct from the OAuth client's token session (keyed by did in
// oauth-stores.ts): this one only names who is signed in; tokens stay
// server-side under the OAuth client's control.

/** What the app knows about the signed-in account. */
export interface SessionUser {
  did: string
  handle: string
  displayName?: string
  avatarUrl?: string
}

export const APP_SESSION_TTL_SECONDS = 60 * 60 * 24 * 30

const KEY = {
  session: (sid: string) => environmentKey(`auth:app-session:${sid}`),
} as const

export function newSessionId(): string {
  return randomBytes(32).toString('base64url')
}

export async function createAppSession(
  kv: AuthKv,
  user: SessionUser,
): Promise<string> {
  const sid = newSessionId()
  await kv.set(KEY.session(sid), JSON.stringify(user), APP_SESSION_TTL_SECONDS)
  return sid
}

export async function getAppSession(
  kv: AuthKv,
  sid: string,
): Promise<SessionUser | null> {
  const raw = await kv.get(KEY.session(sid))
  if (raw === null) return null
  return JSON.parse(raw) as SessionUser
}

export async function deleteAppSession(kv: AuthKv, sid: string): Promise<void> {
  await kv.del(KEY.session(sid))
}
