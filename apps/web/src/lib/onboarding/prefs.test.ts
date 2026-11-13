import { describe, expect, it } from 'vitest'
import { InMemoryAuthKv } from '@atoll/core/auth/kv'
import { environmentKey } from '@atoll/core/redis'
import {
  readDiscoveryPrefs,
  resolvePrefsWrite,
  toDiscoveryPrefs,
  toDiscoveryPrefsPatch,
  writeDiscoveryPrefs,
} from './prefs'

const DID = 'did:plc:alice'

describe('toDiscoveryPrefs', () => {
  it('passes a well-formed payload through', () => {
    expect(
      toDiscoveryPrefs({
        region: { lat: 52.52, lng: 13.405, city: 'Berlin' },
        interests: ['Music', 'theatre'],
      }),
    ).toEqual({
      region: { lat: 52.52, lng: 13.405, city: 'Berlin' },
      interests: ['Music', 'theatre'],
    })
  })

  it('accepts a null region', () => {
    expect(toDiscoveryPrefs({ region: null, interests: [] })).toEqual({
      region: null,
      interests: [],
    })
  })

  it('degrades an invalid region to null instead of failing the save', () => {
    expect(
      toDiscoveryPrefs({ region: { lat: 999, lng: 0 }, interests: ['music'] }),
    ).toEqual({ region: null, interests: ['music'] })
  })

  it('normalizes interests the same way the client does', () => {
    expect(
      toDiscoveryPrefs({
        region: null,
        interests: [' music ', 'MUSIC', '', 'all', 'art'],
      }).interests,
    ).toEqual(['music', 'art'])
  })

  it('rejects payloads without a usable interests array', () => {
    expect(() => toDiscoveryPrefs(null)).toThrow()
    expect(() => toDiscoveryPrefs({ region: null })).toThrow()
    expect(() =>
      toDiscoveryPrefs({ region: null, interests: [1, 2] }),
    ).toThrow()
  })

  it('bounds a forged payload instead of walking it', () => {
    expect(() =>
      toDiscoveryPrefs({
        region: null,
        interests: Array.from({ length: 101 }, () => 'x'),
      }),
    ).toThrow()
    // An oversized single tag is dropped by normalization, not stored.
    expect(
      toDiscoveryPrefs({ region: null, interests: ['x'.repeat(100), 'music'] })
        .interests,
    ).toEqual(['music'])
  })
})

describe('discovery prefs storage', () => {
  it('round-trips through the kv', async () => {
    const kv = new InMemoryAuthKv()
    const prefs = {
      region: { lat: 1, lng: 2, city: 'X' },
      interests: ['music'],
    }
    await writeDiscoveryPrefs(kv, DID, prefs)
    await expect(readDiscoveryPrefs(kv, DID)).resolves.toEqual(prefs)
  })

  it('keeps accounts separate', async () => {
    const kv = new InMemoryAuthKv()
    await writeDiscoveryPrefs(kv, DID, { region: null, interests: ['music'] })
    await expect(readDiscoveryPrefs(kv, 'did:plc:bob')).resolves.toBeNull()
  })

  it('reads missing or corrupt entries as null', async () => {
    // The corrupt values are planted under the key the store actually
    // reads — through environmentKey, like every sibling auth store — or
    // this test passes vacuously on a key the store never consults.
    const kv = new InMemoryAuthKv()
    const key = environmentKey(`auth:prefs:discovery:${DID}`)
    await expect(readDiscoveryPrefs(kv, DID)).resolves.toBeNull()
    await kv.set(key, 'not json')
    await expect(readDiscoveryPrefs(kv, DID)).resolves.toBeNull()
    await kv.set(key, '{"region":null}')
    await expect(readDiscoveryPrefs(kv, DID)).resolves.toBeNull()
  })

  it('namespaces the key by environment, like every sibling auth store', async () => {
    // A preview deployment on the shared Redis must not read or clobber
    // production viewers' picks. Tests run as 'development', where every
    // key is prefixed — so the bare key must stay empty after a write, and
    // the prefixed one must hold it.
    const kv = new InMemoryAuthKv()
    await writeDiscoveryPrefs(kv, DID, { region: null, interests: ['music'] })
    await expect(kv.get(`auth:prefs:discovery:${DID}`)).resolves.toBeNull()
    await expect(
      kv.get(environmentKey(`auth:prefs:discovery:${DID}`)),
    ).resolves.not.toBeNull()
  })
})

describe('toDiscoveryPrefsPatch', () => {
  it('treats null or absent interests as "no opinion"', () => {
    expect(toDiscoveryPrefsPatch({ region: null, interests: null })).toEqual({
      region: null,
      interests: null,
    })
    expect(toDiscoveryPrefsPatch({ region: null })).toEqual({
      region: null,
      interests: null,
    })
  })

  it('still validates a provided interests array', () => {
    expect(
      toDiscoveryPrefsPatch({ region: null, interests: [' music '] }),
    ).toEqual({ region: null, interests: ['music'] })
    expect(() =>
      toDiscoveryPrefsPatch({ region: null, interests: [1] }),
    ).toThrow()
  })
})

describe('resolvePrefsWrite', () => {
  const REGION = { lat: 52.52, lng: 13.405, city: 'Berlin' }

  it('preserves stored interests when the patch has no opinion — the welcome screen can no longer produce them', async () => {
    const kv = new InMemoryAuthKv()
    await writeDiscoveryPrefs(kv, DID, { region: null, interests: ['techno'] })
    expect(
      await resolvePrefsWrite(kv, DID, { region: REGION, interests: null }),
    ).toEqual({ region: REGION, interests: ['techno'] })
  })

  it('writes a provided list through, including an explicit clear', async () => {
    const kv = new InMemoryAuthKv()
    await writeDiscoveryPrefs(kv, DID, { region: null, interests: ['techno'] })
    expect(
      await resolvePrefsWrite(kv, DID, { region: null, interests: ['jazz'] }),
    ).toEqual({ region: null, interests: ['jazz'] })
    expect(
      await resolvePrefsWrite(kv, DID, { region: null, interests: [] }),
    ).toEqual({ region: null, interests: [] })
  })

  it('resolves to no interests when nothing is stored either', async () => {
    const kv = new InMemoryAuthKv()
    expect(
      await resolvePrefsWrite(kv, DID, { region: REGION, interests: null }),
    ).toEqual({ region: REGION, interests: [] })
  })
})
