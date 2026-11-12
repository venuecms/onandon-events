import { describe, expect, it } from 'vitest'
import {
  MEDIA_PROXY_PREFIX,
  mediaUpstreamHref,
  proxiedMediaHref,
} from '#/lib/media/url'

describe('proxiedMediaHref', () => {
  it('points a venuecms media url at this origin', () => {
    expect(
      proxiedMediaHref(
        'https://app.venuecms.com/api/v2/media/cdn/inkonst-u2g/cmw0itdj40001l307ks4vb7p8',
      ),
    ).toBe('/api/v2/media/cdn/inkonst-u2g/cmw0itdj40001l307ks4vb7p8')
  })

  it('drops the query, which upstream ignores anyway', () => {
    // Keeping it would let anyone mint unlimited distinct URLs for one
    // image, each one a CDN miss and a fresh upstream fetch.
    expect(
      proxiedMediaHref(
        'https://app.venuecms.com/api/v2/media/cdn/site/abc?w=200&q=80',
      ),
    ).toBe('/api/v2/media/cdn/site/abc')
  })

  it('drops the hash, which never reaches a server', () => {
    expect(
      proxiedMediaHref('https://app.venuecms.com/api/v2/media/cdn/site/abc#x'),
    ).toBe('/api/v2/media/cdn/site/abc')
  })

  it('leaves every other image url alone', () => {
    for (const href of [
      // A different venuecms surface, which is not the proxied path.
      'https://app.venuecms.com/api/v2/events/cdn/site/abc',
      // The site-relative media host, which already sends ACAO *.
      'https://www.venuecms.com/media/sites/cmja/media/a.png',
      'https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:a/bafy@jpeg',
      'https://img.example/a.jpg',
      // Not a url at all, and not this function's job to drop it.
      'javascript:alert(1)',
      '',
    ]) {
      expect(proxiedMediaHref(href)).toBe(href)
    }
  })

  it('does not proxy a lookalike host, port, or scheme', () => {
    for (const href of [
      'https://app.venuecms.com.evil.test/api/v2/media/cdn/site/abc',
      'https://evil.test/app.venuecms.com/api/v2/media/cdn/site/abc',
      'https://app.venuecms.com:8443/api/v2/media/cdn/site/abc',
      'http://app.venuecms.com/api/v2/media/cdn/site/abc',
      'https://user:pw@app.venuecms.com/api/v2/media/cdn/site/abc',
    ]) {
      expect(proxiedMediaHref(href)).toBe(href)
    }
  })

  it('proxies an ordinary filename that needs encoding', () => {
    // A space or a non-ASCII character in an uploaded filename is ordinary,
    // and these are exactly the images CORP blocks — refusing to proxy them
    // would leave VEN-1051 unfixed for whoever uploaded one.
    expect(
      proxiedMediaHref(
        'https://app.venuecms.com/api/v2/media/sites/x/media/Oasen föto.png',
      ),
    ).toBe('/api/v2/media/sites/x/media/Oasen%20f%C3%B6to.png')
  })

  it('leaves a media url this app would refuse to proxy as it is', () => {
    // Shapes mediaUpstreamHref rejects must not be rewritten into a path
    // that then 400s — a direct load of the upstream still works.
    for (const href of [
      'https://app.venuecms.com/api/v2/media/',
      // Decodes to a separator, so it would name a different path upstream.
      'https://app.venuecms.com/api/v2/media/cdn/site/a%2Fb',
      // Decodes to a whole traversal segment (`a..` is just a filename).
      'https://app.venuecms.com/api/v2/media/cdn/site/%2e%2e',
    ]) {
      expect(proxiedMediaHref(href)).toBe(href)
    }
  })

  it('cannot be walked out of the media prefix', () => {
    // `new URL` normalises the dot segments away before the prefix is
    // checked, so the escape attempt no longer looks like a media path and
    // the original href is handed back rather than proxied.
    const href = 'https://app.venuecms.com/api/v2/media/../../../admin/secret'
    expect(proxiedMediaHref(href)).toBe(href)
  })
})

describe('mediaUpstreamHref', () => {
  it('maps a proxied request path back onto the media host', () => {
    expect(mediaUpstreamHref('/api/v2/media/cdn/inkonst-u2g/cmw0itdj4')).toBe(
      'https://app.venuecms.com/api/v2/media/cdn/inkonst-u2g/cmw0itdj4',
    )
  })

  it('round-trips what proxiedMediaHref produces', () => {
    const upstream =
      'https://app.venuecms.com/api/v2/media/cdn/site/cmw0itdj40001l307ks4vb7p8'
    const proxied = proxiedMediaHref(upstream)
    expect(proxied.startsWith(MEDIA_PROXY_PREFIX)).toBe(true)
    expect(mediaUpstreamHref(proxied)).toBe(upstream)
  })

  it('refuses anything that is not a plain media path', () => {
    for (const path of [
      // A query is never part of the path, so one embedded here is as
      // invalid as any other stray character.
      '/api/v2/media/',
      '/api/v2/media',
      '/api/v2/mediax/cdn/a',
      '/other/cdn/a',
      // Traversal and empty segments, including the percent-encoded spellings
      // — each would reach upstream as a different path than it reads as.
      '/api/v2/media/../../admin',
      '/api/v2/media/cdn/../secret',
      '/api/v2/media/cdn//a',
      '/api/v2/media/cdn/a%2F..%2Fb',
      '/api/v2/media/cdn/%2e%2e/b',
      // Absolute, which must not become a new origin.
      '/api/v2/media/https://evil.test/a',
    ]) {
      expect(mediaUpstreamHref(path)).toBeUndefined()
    }
  })

  it('keeps a dotted filename, which is an ordinary media name', () => {
    expect(mediaUpstreamHref('/api/v2/media/sites/x/media/a.1.png')).toBe(
      'https://app.venuecms.com/api/v2/media/sites/x/media/a.1.png',
    )
  })

  it('asks upstream for exactly the path it validated', () => {
    // The segment is decoded to be judged, then re-encoded — so a legal
    // escape survives, and upstream cannot read the path any other way than
    // the guard above did.
    expect(
      mediaUpstreamHref('/api/v2/media/sites/x/media/Oasen%20f%C3%B6to.png'),
    ).toBe(
      'https://app.venuecms.com/api/v2/media/sites/x/media/Oasen%20f%C3%B6to.png',
    )
  })

  it('refuses a malformed percent-escape, which has no one reading', () => {
    expect(mediaUpstreamHref('/api/v2/media/cdn/site/a%zz')).toBeUndefined()
    expect(mediaUpstreamHref('/api/v2/media/cdn/site/a%')).toBeUndefined()
  })
})
