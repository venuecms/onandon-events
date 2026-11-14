import { describe, expect, it } from 'vitest'
import { InMemoryAuthKv } from '#/lib/auth/kv'

describe('InMemoryAuthKv', () => {
  it('stores and retrieves values', async () => {
    const kv = new InMemoryAuthKv()
    await kv.set('a', '1')
    expect(await kv.get('a')).toBe('1')
  })

  it('returns null for missing keys', async () => {
    const kv = new InMemoryAuthKv()
    expect(await kv.get('missing')).toBeNull()
  })

  it('deletes keys', async () => {
    const kv = new InMemoryAuthKv()
    await kv.set('a', '1')
    await kv.del('a')
    expect(await kv.get('a')).toBeNull()
  })

  it('expires keys after the ttl', async () => {
    let now = 1_000_000
    const kv = new InMemoryAuthKv(() => now)
    await kv.set('a', '1', 60)
    expect(await kv.get('a')).toBe('1')
    now += 61_000
    expect(await kv.get('a')).toBeNull()
  })

  it('keeps keys without a ttl forever', async () => {
    let now = 1_000_000
    const kv = new InMemoryAuthKv(() => now)
    await kv.set('a', '1')
    now += 365 * 24 * 3600 * 1000
    expect(await kv.get('a')).toBe('1')
  })
})
