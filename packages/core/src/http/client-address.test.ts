import { describe, expect, it } from 'vitest'
import { clientAddress } from './client-address.ts'

function withHeaders(headers: Record<string, string>): Request {
  return new Request('https://api.example.test/v1/events', { headers })
}

describe('clientAddress', () => {
  // The chain wins, and that is the whole point: `x-real-ip` names only the
  // peer the nearest proxy accepted, which behind the front end's rewrite is
  // that rewrite — the same value for every viewer. Preferring it would key
  // every anonymous caller to one bucket.
  it('prefers the forwarded chain over the nearest proxy’s own address', () => {
    expect(
      clientAddress(
        withHeaders({
          'x-real-ip': '203.0.113.7',
          'x-forwarded-for': '198.51.100.2',
        }),
      ),
    ).toBe('198.51.100.2')
  })

  it('falls back to the single-value header when no chain is sent', () => {
    expect(clientAddress(withHeaders({ 'x-real-ip': '203.0.113.7' }))).toBe(
      '203.0.113.7',
    )
  })

  it('falls back when the chain holds nothing usable', () => {
    expect(
      clientAddress(
        withHeaders({
          'x-forwarded-for': ' , ',
          'x-real-ip': '203.0.113.7',
        }),
      ),
    ).toBe('203.0.113.7')
  })

  it('takes the first entry of a forwarded chain', () => {
    expect(
      clientAddress(
        withHeaders({ 'x-forwarded-for': '203.0.113.7, 198.51.100.2' }),
      ),
    ).toBe('203.0.113.7')
  })

  it('trims the entry a chain spaces out', () => {
    expect(
      clientAddress(withHeaders({ 'x-forwarded-for': ' 203.0.113.7 ' })),
    ).toBe('203.0.113.7')
  })

  it('keeps an IPv6 address whole', () => {
    expect(
      clientAddress(withHeaders({ 'x-real-ip': '2001:db8::dead:beef' })),
    ).toBe('2001:db8::dead:beef')
  })

  it('answers undefined when no proxy says', () => {
    expect(clientAddress(withHeaders({}))).toBeUndefined()
    expect(
      clientAddress(withHeaders({ 'x-forwarded-for': '' })),
    ).toBeUndefined()
    expect(
      clientAddress(withHeaders({ 'x-forwarded-for': ' , 198.51.100.2' })),
    ).toBeUndefined()
  })

  // A key built from this is a redis key, and the header is a caller's to set.
  it('refuses a value too long to be an address', () => {
    expect(
      clientAddress(withHeaders({ 'x-real-ip': '9'.repeat(65) })),
    ).toBeUndefined()
    expect(clientAddress(withHeaders({ 'x-real-ip': '9'.repeat(64) }))).toBe(
      '9'.repeat(64),
    )
  })
})
