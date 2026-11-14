import { describe, expect, it } from 'vitest'
import { isDid, safeHref } from './url.ts'

describe('safeHref', () => {
  it('allows http and https URLs', () => {
    expect(safeHref('https://example.com/tickets')).toBe(
      'https://example.com/tickets',
    )
    expect(safeHref('http://example.com')).toBe('http://example.com')
  })

  it('drops dangerous or non-navigable schemes', () => {
    expect(safeHref('javascript:alert(document.cookie)')).toBeUndefined()
    expect(safeHref('data:text/html,<script>1</script>')).toBeUndefined()
    expect(safeHref('vbscript:msgbox(1)')).toBeUndefined()
    expect(safeHref('at://did:plc:abc/app.bsky.feed.post/1')).toBeUndefined()
  })

  it('drops empty and malformed values', () => {
    expect(safeHref(undefined)).toBeUndefined()
    expect(safeHref(null)).toBeUndefined()
    expect(safeHref('')).toBeUndefined()
    expect(safeHref('not a url')).toBeUndefined()
  })
})

describe('isDid', () => {
  it('accepts the DID shapes the app stores and links', () => {
    expect(isDid('did:plc:abc123xyz')).toBe(true)
    expect(isDid('did:web:example.com')).toBe(true)
  })

  it('rejects junk params and separator smuggling', () => {
    expect(isDid('ohm')).toBe(false)
    expect(isDid('did:')).toBe(false)
    expect(isDid('did:plc:abc/def')).toBe(false)
    expect(isDid('did:plc:abc%2Fdef')).toBe(false)
  })
})
