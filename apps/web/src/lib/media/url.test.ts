import { afterEach, describe, expect, it, vi } from 'vitest'
import { mediaHref } from './url'
import { publicApiBaseUrl } from '#/lib/api/base-url'

vi.mock('#/lib/api/base-url', () => ({ publicApiBaseUrl: vi.fn() }))

const UPSTREAM = 'https://app.venuecms.com/api/v2/media/cdn/site/abc'

afterEach(() => {
  vi.resetAllMocks()
})

describe('mediaHref', () => {
  it('keeps the proxy path relative when the API shares this origin', () => {
    vi.mocked(publicApiBaseUrl).mockReturnValue('')

    expect(mediaHref(UPSTREAM)).toBe('/api/v2/media/cdn/site/abc')
  })

  it('addresses the API origin when there is a separate one', () => {
    vi.mocked(publicApiBaseUrl).mockReturnValue('https://api-events.onandon.cc')

    expect(mediaHref(UPSTREAM)).toBe(
      'https://api-events.onandon.cc/api/v2/media/cdn/site/abc',
    )
  })

  it('leaves an href the proxy will not serve alone', () => {
    vi.mocked(publicApiBaseUrl).mockReturnValue('https://api-events.onandon.cc')

    expect(mediaHref('https://example.com/photo.jpg')).toBe(
      'https://example.com/photo.jpg',
    )
    expect(mediaHref('https://app.venuecms.com/other/path')).toBe(
      'https://app.venuecms.com/other/path',
    )
  })
})
