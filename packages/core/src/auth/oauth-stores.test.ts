import { describe, expect, it } from 'vitest'
import type {
  NodeSavedSession,
  NodeSavedState,
} from '@atproto/oauth-client-node'
import { InMemoryAuthKv } from './kv.ts'
import type { AuthKv } from './kv.ts'
import {
  createOAuthCaches,
  createSessionStore,
  createStateStore,
} from './oauth-stores.ts'
import { environmentKey } from '../redis.ts'

const savedState = {
  iss: 'https://bsky.social',
  dpopJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'd' },
  verifier: 'verifier',
  appState: undefined,
} as unknown as NodeSavedState

const savedSession = {
  dpopJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'd' },
  tokenSet: {
    iss: 'https://bsky.social',
    sub: 'did:plc:abc',
    aud: 'https://pds.example',
    scope: 'atproto',
    access_token: 'at',
    refresh_token: 'rt',
    token_type: 'DPoP',
  },
} as unknown as NodeSavedSession

describe('createStateStore', () => {
  it('round-trips state objects as JSON', async () => {
    const store = createStateStore(new InMemoryAuthKv())
    await store.set('key1', savedState)
    expect(await store.get('key1')).toEqual(savedState)
  })

  it('returns undefined for unknown keys', async () => {
    const store = createStateStore(new InMemoryAuthKv())
    expect(await store.get('nope')).toBeUndefined()
  })

  it('deletes state', async () => {
    const store = createStateStore(new InMemoryAuthKv())
    await store.set('key1', savedState)
    await store.del('key1')
    expect(await store.get('key1')).toBeUndefined()
  })

  it('drops corrupt entries instead of throwing', async () => {
    const kv = new InMemoryAuthKv()
    await kv.set(environmentKey('auth:oauth:state:key1'), 'not json{')
    const store = createStateStore(kv)
    expect(await store.get('key1')).toBeUndefined()
    expect(await kv.get(environmentKey('auth:oauth:state:key1'))).toBeNull()
  })

  it('expires state entries', async () => {
    let now = 0
    const store = createStateStore(new InMemoryAuthKv(() => now))
    await store.set('key1', savedState)
    now += 2 * 60 * 60 * 1000
    expect(await store.get('key1')).toBeUndefined()
  })
})

describe('createSessionStore', () => {
  it('round-trips sessions keyed by did', async () => {
    const store = createSessionStore(new InMemoryAuthKv())
    await store.set('did:plc:abc', savedSession)
    expect(await store.get('did:plc:abc')).toEqual(savedSession)
  })

  it('deletes sessions', async () => {
    const store = createSessionStore(new InMemoryAuthKv())
    await store.set('did:plc:abc', savedSession)
    await store.del('did:plc:abc')
    expect(await store.get('did:plc:abc')).toBeUndefined()
  })

  it('keeps state and session keyspaces separate', async () => {
    const kv = new InMemoryAuthKv()
    const states = createStateStore(kv)
    const sessions = createSessionStore(kv)
    await states.set('did:plc:abc', savedState)
    expect(await sessions.get('did:plc:abc')).toBeUndefined()
  })
})

describe('createOAuthCaches', () => {
  const didDoc = { id: 'did:plc:abc', service: [] }

  it('round-trips DID documents through the kv', async () => {
    const { didCache } = createOAuthCaches(new InMemoryAuthKv())
    await didCache.set('did:plc:abc', didDoc as never)
    expect(await didCache.get('did:plc:abc')).toEqual(didDoc)
  })

  it('returns undefined for unknown keys', async () => {
    const { authorizationServerMetadataCache } = createOAuthCaches(
      new InMemoryAuthKv(),
    )
    expect(await authorizationServerMetadataCache.get('https://pds')).toBe(
      undefined,
    )
  })

  it('serves a stored null as null, not a miss', async () => {
    const { protectedResourceMetadataCache } = createOAuthCaches(
      new InMemoryAuthKv(),
    )
    await protectedResourceMetadataCache.set('https://pds', null)
    expect(await protectedResourceMetadataCache.get('https://pds')).toBeNull()
  })

  it('builds no handle cache, which would store failed resolutions for every instance', () => {
    expect('handleCache' in createOAuthCaches(new InMemoryAuthKv())).toBe(false)
  })

  it('keeps each cache in its own keyspace', async () => {
    const kv = new InMemoryAuthKv()
    const caches = createOAuthCaches(kv)
    await caches.dpopNonceCache.set('did:plc:abc', 'nonce-1')
    expect(await caches.didCache.get('did:plc:abc')).toBeUndefined()
    expect(await caches.dpopNonceCache.get('did:plc:abc')).toBe('nonce-1')
  })

  it('expires metadata entries', async () => {
    let now = 0
    const { didCache } = createOAuthCaches(new InMemoryAuthKv(() => now))
    await didCache.set('did:plc:abc', didDoc as never)
    now += 2 * 60 * 60 * 1000
    expect(await didCache.get('did:plc:abc')).toBeUndefined()
  })

  it('treats a failing kv as a miss instead of failing the restore', async () => {
    const broken: AuthKv = {
      get: async () => {
        throw new Error('redis down')
      },
      set: async () => {
        throw new Error('redis down')
      },
      del: async () => {
        throw new Error('redis down')
      },
    }
    const { didCache } = createOAuthCaches(broken)
    await expect(didCache.set('did:plc:abc', didDoc as never)).resolves.toBe(
      undefined,
    )
    expect(await didCache.get('did:plc:abc')).toBeUndefined()
    await expect(didCache.del('did:plc:abc')).resolves.toBe(undefined)
  })

  it('treats a corrupt entry as a miss', async () => {
    const kv = new InMemoryAuthKv()
    await kv.set(environmentKey('auth:oauth:cache:did:did:plc:abc'), '{nope')
    const { didCache } = createOAuthCaches(kv)
    expect(await didCache.get('did:plc:abc')).toBeUndefined()
  })

  it('answers repeat nonce reads from memory, not the kv', async () => {
    const kv = new InMemoryAuthKv()
    let reads = 0
    const counting: AuthKv = {
      get: (key) => {
        reads += 1
        return kv.get(key)
      },
      set: (key, value, ttlSeconds) => kv.set(key, value, ttlSeconds),
      del: (key) => kv.del(key),
    }
    const { dpopNonceCache } = createOAuthCaches(counting)

    await dpopNonceCache.set('https://pds', 'nonce-1')
    expect(await dpopNonceCache.get('https://pds')).toBe('nonce-1')
    expect(reads).toBe(0)
  })

  it('reaches the kv for a nonce another instance stored', async () => {
    const kv = new InMemoryAuthKv()
    const first = createOAuthCaches(kv)
    const second = createOAuthCaches(kv)

    await first.dpopNonceCache.set('https://pds', 'nonce-1')
    expect(await second.dpopNonceCache.get('https://pds')).toBe('nonce-1')
  })
})
