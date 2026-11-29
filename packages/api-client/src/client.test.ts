import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CLIENT_CALLS, uncoveredMethods } from './calls.ts'
import { createApiClient } from './client.ts'
import type { FetchLike } from './http.ts'

// What each method puts on the wire. The paths are asserted here as strings
// and asserted again against the service's router in apps/api — this suite
// says what the client sends, that one says the service answers it.

type FetchArgs = Parameters<FetchLike>

// What the service answers, which the transport holds it to: JSON, or a 204
// for the calls the table marks `noContent`. A stub answering 200 for one of
// those is a service this client refuses to believe, which is the point of the
// guard — so each test says which kind of call it is making.
const JSON_OK = () =>
  new Response(JSON.stringify({}), {
    headers: { 'content-type': 'application/json' },
  })

let answer: () => Response = JSON_OK

const fetchMock = vi.fn(async (_input: FetchArgs[0], _init?: FetchArgs[1]) =>
  answer(),
)

const client = createApiClient({
  baseUrl: 'https://api.test',
  fetch: fetchMock,
})

function sent(): { method: string; url: URL; body: unknown } {
  const [url, init] = fetchMock.mock.calls[0]
  const request = init ?? {}
  return {
    method: request.method ?? 'GET',
    url: new URL(String(url)),
    body:
      typeof request.body === 'string'
        ? (JSON.parse(request.body) as unknown)
        : undefined,
  }
}

beforeEach(() => {
  fetchMock.mockClear()
  answer = JSON_OK
})

describe('every method', () => {
  it('is covered by the call table', () => {
    expect(uncoveredMethods(client)).toEqual([])
  })

  it.each(CLIENT_CALLS)(
    '$name is a $method to $path',
    async ({ method, path, noContent, invoke }) => {
      if (noContent) answer = () => new Response(null, { status: 204 })
      await invoke(client)

      expect(sent().method).toBe(method)
      expect(sent().url.pathname).toBe(path)
    },
  )

  it.each(CLIENT_CALLS)(
    '$name sends one request',
    async ({ noContent, invoke }) => {
      if (noContent) answer = () => new Response(null, { status: 204 })
      await invoke(client)

      expect(fetchMock).toHaveBeenCalledTimes(1)
    },
  )
})

describe('the reads', () => {
  it('puts the feed request on the query string', async () => {
    await client.events.feed({ q: 'drone', tag: ['noise', 'jazz'], limit: 24 })

    expect(sent().url.search).toBe('?q=drone&tag=noise&tag=jazz&limit=24')
  })

  it('splits a venue page into the DID path and the page query', async () => {
    await client.venues.events({
      did: 'did:plc:venue',
      cursor: 'c1',
      limit: 12,
    })

    expect(sent().url.pathname).toBe('/v1/venues/did:plc:venue/events')
    expect(sent().url.search).toBe('?cursor=c1&limit=12')
  })

  // Flat coordinates: a query string has no encoding for the nested region
  // that an OpenAPI parameter also agrees on.
  it('flattens a region into coordinates', async () => {
    await client.onboarding.followSuggestions({
      lat: 59.3293,
      lng: 18.0686,
      city: 'Stockholm',
    })

    expect(sent().url.search).toBe('?lat=59.3293&lng=18.0686')
  })

  it('asks for the rail with no coordinates when there is no region', async () => {
    await client.onboarding.followSuggestions(null)

    expect(sent().url.search).toBe('')
  })

  it('encodes a DID and an rkey into the path', async () => {
    await client.events.viewerState({ did: 'did:web:a b', rkey: 'r/1' })

    expect(sent().url.pathname).toBe(
      '/v1/events/did:web:a%20b/r%2F1/viewer-state',
    )
  })
})

describe('the writes', () => {
  it('sends the save as the body', async () => {
    await client.curation.save({ did: 'did:plc:v', rkey: 'r', saved: false })

    expect(sent().body).toEqual({ did: 'did:plc:v', rkey: 'r', saved: false })
  })

  // The service rejects a claim whose body and path disagree, so the path is
  // taken from the claim and they cannot.
  it('addresses a claim by the DID in its own body', async () => {
    await client.venues.claim({ did: 'did:plc:venue', name: 'Fylkingen' })

    expect(sent().url.pathname).toBe('/v1/venues/did:plc:venue/claim')
    expect(sent().body).toMatchObject({ did: 'did:plc:venue' })
  })

  it('sends a delete with no body at all', async () => {
    answer = () => new Response(null, { status: 204 })
    await client.events.remove({ did: 'did:plc:v', rkey: 'r' })

    expect(sent().method).toBe('DELETE')
    expect(sent().body).toBeUndefined()
  })
})
