import { describe, expect, it } from 'vitest'
import { accountDisplayName, accountInitial } from './display'

describe('accountDisplayName', () => {
  it('is the trimmed display name when there is one', () => {
    expect(
      accountDisplayName({
        did: 'did:plc:a',
        handle: 'alice.bsky.social',
        displayName: '  Scott Cazan ',
      }),
    ).toBe('Scott Cazan')
  })

  it('is null for a name nothing would paint', () => {
    for (const displayName of ['\u200B\u200B', '\u0301', '\u00AD \u200F']) {
      expect(
        accountDisplayName({
          did: 'did:plc:a',
          handle: 'alice.bsky.social',
          displayName,
        }),
      ).toBeNull()
    }
  })

  it('is null when the account has none', () => {
    expect(
      accountDisplayName({ did: 'did:plc:a', handle: 'alice.bsky.social' }),
    ).toBeNull()
    expect(
      accountDisplayName({
        did: 'did:plc:a',
        handle: 'alice.bsky.social',
        displayName: '   ',
      }),
    ).toBeNull()
  })
})

describe('accountInitial', () => {
  it('uses the display name when there is one', () => {
    expect(
      accountInitial({
        did: 'did:plc:a',
        handle: 'alice.bsky.social',
        displayName: 'Scott Cazan',
      }),
    ).toBe('S')
  })

  it('falls back to the handle when the display name is blank', () => {
    expect(
      accountInitial({
        did: 'did:plc:a',
        handle: 'alice.bsky.social',
        displayName: '   ',
      }),
    ).toBe('A')
    expect(
      accountInitial({ did: 'did:plc:a', handle: 'alice.bsky.social' }),
    ).toBe('A')
  })

  it('takes a whole code point, never half a surrogate pair', () => {
    expect(
      accountInitial({
        did: 'did:plc:a',
        handle: 'party.example',
        displayName: '🎉 party',
      }),
    ).toBe('🎉')
  })

  it('takes a whole grapheme cluster, not the first code point in it', () => {
    expect(
      accountInitial({
        did: 'did:plc:a',
        handle: 'berlin.example',
        displayName: '🇩🇪 Berlin Shows',
      }),
    ).toBe('🇩🇪')
  })

  it('skips leading marks that would paint an empty circle', () => {
    for (const displayName of ['\u200F\u200BNadia', '\u0301Nadia']) {
      expect(
        accountInitial({
          did: 'did:plc:a',
          handle: 'rtl.example',
          displayName,
        }),
      ).toBe('N')
    }
  })

  it('falls back to the handle when the whole name is invisible', () => {
    expect(
      accountInitial({
        did: 'did:plc:a',
        handle: 'alice.bsky.social',
        displayName: '\u200B\u0301',
      }),
    ).toBe('A')
  })

  it('stays one character when uppercasing grows the letter', () => {
    expect(
      accountInitial({
        did: 'did:plc:a',
        handle: 'strasse.example',
        displayName: 'ßotschaft',
      }),
    ).toBe('S')
  })

  it('degrades to a placeholder when there is nothing to show', () => {
    expect(accountInitial({ did: 'did:plc:a', handle: '' })).toBe('?')
    expect(
      accountInitial({
        did: 'did:plc:a',
        handle: '',
        displayName: '\u200B\u200B',
      }),
    ).toBe('?')
  })
})
