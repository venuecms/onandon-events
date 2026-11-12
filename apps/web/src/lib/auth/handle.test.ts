import { describe, expect, it } from 'vitest'
import { normalizeLoginInput } from '#/lib/auth/handle'

describe('normalizeLoginInput', () => {
  it('accepts a plain handle', () => {
    expect(normalizeLoginInput('alice.bsky.social')).toBe('alice.bsky.social')
  })

  it('strips a leading @ and whitespace', () => {
    expect(normalizeLoginInput('  @alice.bsky.social ')).toBe(
      'alice.bsky.social',
    )
  })

  it('lowercases handles', () => {
    expect(normalizeLoginInput('Alice.Bsky.Social')).toBe('alice.bsky.social')
  })

  it('accepts custom domain handles', () => {
    expect(normalizeLoginInput('events.venuecms.com')).toBe(
      'events.venuecms.com',
    )
  })

  it('passes DIDs through without lowercasing', () => {
    expect(normalizeLoginInput('did:plc:ABC123xyz')).toBe('did:plc:ABC123xyz')
    expect(normalizeLoginInput('did:web:Example.com')).toBe(
      'did:web:Example.com',
    )
  })

  it('rejects malformed DIDs instead of passing them to authorize', () => {
    expect(normalizeLoginInput('did:plc:')).toBeNull()
    expect(normalizeLoginInput('did:plc:abc%2Fdef')).toBeNull()
    expect(normalizeLoginInput('did:plc:abc def')).toBeNull()
  })

  it('rejects empty and whitespace-only input', () => {
    expect(normalizeLoginInput('')).toBeNull()
    expect(normalizeLoginInput('   ')).toBeNull()
  })

  it('rejects single-label names', () => {
    expect(normalizeLoginInput('alice')).toBeNull()
  })

  it('rejects names with invalid characters', () => {
    expect(normalizeLoginInput('al ice.bsky.social')).toBeNull()
    expect(normalizeLoginInput('alice!.bsky.social')).toBeNull()
  })

  it('rejects numeric-only TLDs', () => {
    expect(normalizeLoginInput('alice.123')).toBeNull()
  })
})
