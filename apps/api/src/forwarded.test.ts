import { describe, expect, it } from 'vitest'
import { withForwardedProto } from './forwarded.ts'

// What a wrong answer here looks like: a deployment that works, and an RSS
// document whose self-link and event links say `http://`. A subscriber keeps
// those URLs.

describe('withForwardedProto', () => {
  it('reads the scheme the client used, not the one the proxy spoke', () => {
    const request = new Request('http://api.example/api/feed.xml?did=x', {
      headers: { 'x-forwarded-proto': 'https' },
    })

    expect(new URL(withForwardedProto(request).url).origin).toBe(
      'https://api.example',
    )
  })

  it('keeps the path and the query, which is what gets published', () => {
    const corrected = withForwardedProto(
      new Request('http://api.example/api/feed.xml?did=did%3Aplc%3Aa', {
        headers: { 'x-forwarded-proto': 'https' },
      }),
    )

    expect(corrected.url).toBe(
      'https://api.example/api/feed.xml?did=did%3Aplc%3Aa',
    )
  })

  // A chain appends, so the first entry is the client's and the rest are hops.
  it('takes the first entry of a proxy chain', () => {
    const request = new Request('http://api.example/healthz', {
      headers: { 'x-forwarded-proto': 'https, http' },
    })

    expect(withForwardedProto(request).url).toMatch(/^https:/)
  })

  it('leaves a request with nothing to correct exactly as it is', () => {
    const plain = new Request('http://localhost:3001/healthz')
    const agreeing = new Request('https://api.example/healthz', {
      headers: { 'x-forwarded-proto': 'https' },
    })
    const nonsense = new Request('http://api.example/healthz', {
      headers: { 'x-forwarded-proto': 'gopher' },
    })

    expect(withForwardedProto(plain)).toBe(plain)
    expect(withForwardedProto(agreeing)).toBe(agreeing)
    expect(withForwardedProto(nonsense)).toBe(nonsense)
  })

  // The headers travel or every request arrives unauthenticated, and the body
  // travels or every mutation arrives empty.
  it('carries the method, the headers and the body across', async () => {
    const corrected = withForwardedProto(
      new Request('http://api.example/v1/saves', {
        method: 'POST',
        headers: {
          'x-forwarded-proto': 'https',
          cookie: 'atoll_sid=abc',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ saved: true }),
      }),
    )

    expect(corrected.method).toBe('POST')
    expect(corrected.headers.get('cookie')).toBe('atoll_sid=abc')
    await expect(corrected.json()).resolves.toEqual({ saved: true })
  })
})
