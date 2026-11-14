import { describe, expect, it } from 'vitest'
import { InMemoryAuthKv } from '#/lib/auth/kv'
import {
  createAppSession,
  deleteAppSession,
  getAppSession,
  newSessionId,
} from '#/lib/auth/app-session'

const user = {
  did: 'did:plc:abc',
  handle: 'alice.bsky.social',
  displayName: 'Alice',
  avatarUrl: 'https://cdn.example/avatar.jpg',
}

describe('app sessions', () => {
  it('creates a session retrievable by sid', async () => {
    const kv = new InMemoryAuthKv()
    const sid = await createAppSession(kv, user)
    expect(await getAppSession(kv, sid)).toEqual(user)
  })

  it('returns null for unknown or empty sids', async () => {
    const kv = new InMemoryAuthKv()
    expect(await getAppSession(kv, 'unknown')).toBeNull()
    expect(await getAppSession(kv, '')).toBeNull()
  })

  it('deletes sessions', async () => {
    const kv = new InMemoryAuthKv()
    const sid = await createAppSession(kv, user)
    await deleteAppSession(kv, sid)
    expect(await getAppSession(kv, sid)).toBeNull()
  })

  it('expires sessions after 30 days', async () => {
    let now = 0
    const kv = new InMemoryAuthKv(() => now)
    const sid = await createAppSession(kv, user)
    now += 31 * 24 * 60 * 60 * 1000
    expect(await getAppSession(kv, sid)).toBeNull()
  })

  it('generates unguessable, url-safe session ids', () => {
    const a = newSessionId()
    const b = newSessionId()
    expect(a).not.toBe(b)
    expect(a.length).toBeGreaterThanOrEqual(40)
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/)
  })
})
