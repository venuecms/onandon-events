import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  TYPEAHEAD_LIMIT,
  fetchHandleSuggestions,
  handleTypeaheadQuery,
  normalizeHandleQuery,
  parseTypeaheadBody,
} from './handle-typeahead'

describe('normalizeHandleQuery', () => {
  it('trims and strips one leading @', () => {
    expect(normalizeHandleQuery('  @alice.bsky.social ')).toBe(
      'alice.bsky.social',
    )
  })

  it('trims again after the @ — mobile keyboards insert a space there', () => {
    expect(normalizeHandleQuery('@ alice.bsky.social')).toBe(
      'alice.bsky.social',
    )
  })

  it('needs two characters after stripping the @', () => {
    expect(normalizeHandleQuery('')).toBeNull()
    expect(normalizeHandleQuery('a')).toBeNull()
    expect(normalizeHandleQuery('@a')).toBeNull()
    expect(normalizeHandleQuery('al')).toBe('al')
  })

  it('never searches a full DID', () => {
    expect(normalizeHandleQuery('did:plc:abc123')).toBeNull()
  })
})

describe('parseTypeaheadBody', () => {
  const actor = (handle: string, extra: Record<string, unknown> = {}) => ({
    did: `did:plc:${handle}`,
    handle,
    ...extra,
  })

  it('keeps did, handle, displayName and avatar', () => {
    const body = {
      actors: [
        actor('alice.bsky.social', {
          displayName: 'Alice',
          avatar: 'https://cdn.example/alice.jpg',
        }),
      ],
    }
    expect(parseTypeaheadBody(body)).toEqual([
      {
        did: 'did:plc:alice.bsky.social',
        handle: 'alice.bsky.social',
        displayName: 'Alice',
        avatar: 'https://cdn.example/alice.jpg',
      },
    ])
  })

  it('degrades unusable bodies and entries to no suggestions', () => {
    expect(parseTypeaheadBody(null)).toEqual([])
    expect(parseTypeaheadBody('nope')).toEqual([])
    expect(parseTypeaheadBody({ actors: 'nope' })).toEqual([])
    expect(
      parseTypeaheadBody({ actors: [null, 7, { did: 'did:plc:x' }] }),
    ).toEqual([])
  })

  it('drops handle.invalid and blank display names', () => {
    const body = {
      actors: [
        actor('handle.invalid'),
        actor('bob.example.com', { displayName: '   ' }),
      ],
    }
    expect(parseTypeaheadBody(body)).toEqual([
      { did: 'did:plc:bob.example.com', handle: 'bob.example.com' },
    ])
  })

  it('gates the avatar like any untrusted URL headed for an <img src>', () => {
    const body = {
      actors: [
        actor('eve.example.com', { avatar: 'javascript:alert(1)' }),
        actor('mallory.example.com', { avatar: 'not a url' }),
      ],
    }
    for (const suggestion of parseTypeaheadBody(body)) {
      expect(suggestion.avatar).toBeUndefined()
    }
  })

  it('requires a real DID and collapses duplicates — the did is the row key', () => {
    const body = {
      actors: [
        { did: '', handle: 'nodid.example.com' },
        { did: 'https://evil.example', handle: 'notadid.example.com' },
        actor('alice.bsky.social'),
        { did: 'did:plc:alice.bsky.social', handle: 'alias.example.com' },
      ],
    }
    expect(parseTypeaheadBody(body)).toEqual([
      { did: 'did:plc:alice.bsky.social', handle: 'alice.bsky.social' },
    ])
  })

  it('caps the list at the request limit', () => {
    const body = {
      actors: Array.from({ length: TYPEAHEAD_LIMIT + 5 }, (_, i) =>
        actor(`user${i}.example.com`),
      ),
    }
    expect(parseTypeaheadBody(body)).toHaveLength(TYPEAHEAD_LIMIT)
  })
})

describe('fetchHandleSuggestions', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('asks the public appview for the encoded term and parses the body', async () => {
    const fetchMock = vi.fn((_url: string, _init?: RequestInit) =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            actors: [{ did: 'did:plc:a', handle: 'alice.bsky.social' }],
          }),
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const suggestions = await fetchHandleSuggestions('café corner')
    expect(suggestions).toEqual([
      { did: 'did:plc:a', handle: 'alice.bsky.social' },
    ])
    const url = fetchMock.mock.calls[0]?.[0] ?? ''
    expect(url).toContain(
      'https://public.api.bsky.app/xrpc/app.bsky.actor.searchActorsTypeahead',
    )
    expect(url).toContain('q=caf%C3%A9+corner')
    expect(url).toContain(`limit=${TYPEAHEAD_LIMIT}`)
  })

  it('throws on a non-2xx status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          ok: false,
          status: 502,
          json: () => Promise.resolve({}),
        }),
      ),
    )
    await expect(fetchHandleSuggestions('ali')).rejects.toThrow('502')
  })
})

describe('handleTypeaheadQuery', () => {
  it('is disabled until the input normalizes to a searchable term', () => {
    expect(handleTypeaheadQuery('').enabled).toBe(false)
    expect(handleTypeaheadQuery('@').enabled).toBe(false)
    expect(handleTypeaheadQuery('did:plc:abc').enabled).toBe(false)
    expect(handleTypeaheadQuery('al').enabled).toBe(true)
  })

  it('keys by the normalized term so @alice and alice share an entry', () => {
    expect(handleTypeaheadQuery('@alice').queryKey).toEqual(
      handleTypeaheadQuery(' alice ').queryKey,
    )
  })
})
