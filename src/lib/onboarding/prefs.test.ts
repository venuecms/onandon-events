import { describe, expect, it } from 'vitest'
import { InMemoryAuthKv } from '#/lib/auth/kv'
import {
  readDiscoveryPrefs,
  toDiscoveryPrefs,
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
    const kv = new InMemoryAuthKv()
    await expect(readDiscoveryPrefs(kv, DID)).resolves.toBeNull()
    await kv.set(`auth:prefs:discovery:${DID}`, 'not json')
    await expect(readDiscoveryPrefs(kv, DID)).resolves.toBeNull()
    await kv.set(`auth:prefs:discovery:${DID}`, '{"region":null}')
    await expect(readDiscoveryPrefs(kv, DID)).resolves.toBeNull()
  })
})
