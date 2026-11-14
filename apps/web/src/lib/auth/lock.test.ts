import { describe, expect, it } from 'vitest'
import { createDistributedLock } from '#/lib/auth/lock'
import { environmentKey } from '@atoll/core/redis'

interface FakeEntry {
  value: string
  expiresAt: number
}

function fakeLockClient(now: () => number) {
  const entries = new Map<string, FakeEntry>()
  return {
    entries,
    async set(
      key: string,
      value: string,
      options: { condition: 'NX'; expiration: { type: 'PX'; value: number } },
    ) {
      const existing = entries.get(key)
      if (existing && existing.expiresAt > now()) return null
      entries.set(key, { value, expiresAt: now() + options.expiration.value })
      return 'OK'
    },
    async eval(
      _script: string,
      options: { keys: string[]; arguments: string[] },
    ) {
      const entry = entries.get(options.keys[0])
      if (entry && entry.value === options.arguments[0]) {
        entries.delete(options.keys[0])
        return 1
      }
      return 0
    },
  }
}

describe('createDistributedLock', () => {
  it('runs the callback and releases the lock', async () => {
    const client = fakeLockClient(() => Date.now())
    const lock = createDistributedLock(async () => client)
    const result = await lock('did:plc:abc', async () => 'done')
    expect(result).toBe('done')
    expect(client.entries.size).toBe(0)
  })

  it('serializes two concurrent holders of the same name', async () => {
    const client = fakeLockClient(() => Date.now())
    const lock = createDistributedLock(
      async () => client,
      () => Date.now(),
      // Fast virtual sleep keeps the retry loop snappy in tests.
      () => new Promise((resolve) => setTimeout(resolve, 1)),
    )
    const order: string[] = []
    let releaseFirst: (() => void) | undefined
    const first = lock('did:plc:abc', async () => {
      order.push('first-start')
      await new Promise<void>((resolve) => {
        releaseFirst = resolve
      })
      order.push('first-end')
    })
    // Give the first holder time to acquire before contending.
    await new Promise((resolve) => setTimeout(resolve, 10))
    const second = lock('did:plc:abc', async () => {
      order.push('second')
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    releaseFirst?.()
    await Promise.all([first, second])
    expect(order).toEqual(['first-start', 'first-end', 'second'])
  })

  it('falls back to running the callback when redis is unavailable', async () => {
    const lock = createDistributedLock(async () => null)
    expect(await lock('name', async () => 42)).toBe(42)
  })

  it('runs the callback without the lock when redis dies mid-acquire', async () => {
    const client = {
      async set() {
        throw new Error('connection lost')
      },
      async eval() {
        throw new Error('should not release')
      },
    }
    const lock = createDistributedLock(async () => client)
    expect(await lock('name', async () => 'ran-anyway')).toBe('ran-anyway')
  })

  it('runs the callback even if the lock is never acquired before timeout', async () => {
    let now = 0
    const client = fakeLockClient(() => now)
    await client.set(environmentKey('auth:lock:name'), 'someone-else', {
      condition: 'NX',
      expiration: { type: 'PX', value: 60_000 },
    })
    const lock = createDistributedLock(
      async () => client,
      () => now,
      async () => {
        now += 1_000
      },
    )
    expect(await lock('name', async () => 'ran-anyway')).toBe('ran-anyway')
    // The other holder's lock must not be released by us.
    expect(client.entries.get(environmentKey('auth:lock:name'))?.value).toBe(
      'someone-else',
    )
  })
})
