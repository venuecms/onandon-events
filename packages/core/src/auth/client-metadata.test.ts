import { describe, expect, it } from 'vitest'
import { buildClientMetadata, OAUTH_SCOPE } from './client-metadata.ts'
import { BRAND_NAME } from '../brand.ts'

describe('buildClientMetadata', () => {
  it('builds a loopback client when no app url is configured', () => {
    const metadata = buildClientMetadata(undefined)
    expect(metadata.client_id.startsWith('http://localhost?')).toBe(true)
    expect(metadata.redirect_uris).toEqual([
      'http://127.0.0.1:3000/oauth/callback',
    ])
    expect(metadata.scope).toBe(OAUTH_SCOPE)
  })

  it('treats any non-https app url as loopback', () => {
    for (const url of ['http://localhost:3000', 'http://127.0.0.1:3000']) {
      const metadata = buildClientMetadata(url)
      expect(metadata.client_id.startsWith('http://localhost?')).toBe(true)
    }
  })

  it('builds a discoverable public client from the app url', () => {
    const metadata = buildClientMetadata('https://events.onandon.cc')
    expect(metadata.client_id).toBe(
      'https://events.onandon.cc/oauth/client-metadata.json',
    )
    expect(metadata.redirect_uris).toEqual([
      'https://events.onandon.cc/oauth/callback',
    ])
    // The label the viewer's PDS shows them on the consent screen — the one
    // place the product name leaves the app (VEN-1015).
    expect(metadata.client_name).toBe(BRAND_NAME)
    expect(metadata.token_endpoint_auth_method).toBe('none')
    expect(metadata.dpop_bound_access_tokens).toBe(true)
    expect(metadata.grant_types).toContain('refresh_token')
  })

  it('normalizes the app url to its origin', () => {
    const metadata = buildClientMetadata('https://events.onandon.cc/some/path')
    expect(metadata.client_id).toBe(
      'https://events.onandon.cc/oauth/client-metadata.json',
    )
  })
})
