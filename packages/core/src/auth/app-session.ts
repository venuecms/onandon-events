import { randomBytes } from 'node:crypto'
import type { AuthKv } from './kv.ts'
import { environmentKey } from '../redis.ts'
import type { SessionUser } from '@onandon/events-contracts'

// Keyed by the cookie's random sid; names who is signed in. Tokens stay in the
// OAuth client's own store (oauth-stores.ts).

export type { SessionUser } from '@onandon/events-contracts'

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
