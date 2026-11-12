import { describe, expect, it } from 'vitest'
import type {
  NodeSavedSession,
  NodeSavedState,
} from '@atproto/oauth-client-node'
import { InMemoryAuthKv } from '#/lib/auth/kv'
import { createSessionStore, createStateStore } from '#/lib/auth/oauth-stores'
import { environmentKey } from '@atoll/core/redis'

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
