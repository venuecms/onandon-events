import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MapLink, MapPlaceLink } from './map-link'

describe('MapLink in a server render', () => {
  const target = { label: 'Fylkingen, Stockholm', lat: 59.3157, lng: 18.0598 }

  it('emits the Google Maps href, not a device scheme', () => {
    const html = renderToStaticMarkup(<MapLink target={target} />)
    expect(html).toContain(
      'href="https://www.google.com/maps/search/?api=1&amp;query=59.3157%2C18.0598"',
    )
    expect(html).not.toContain('geo:')
    expect(html).not.toContain('maps.apple.com')
  })

  it('asks for no new tab in the markup every device shares', () => {
    const html = renderToStaticMarkup(<MapLink target={target} />)
    expect(html).not.toContain('target=')
    expect(html).not.toContain('rel=')
  })

  it('reads as the frame’s bracket link, named for its place', () => {
    const html = renderToStaticMarkup(<MapLink target={target} />)
    expect(html).toContain('aria-label="Fylkingen, Stockholm — open in maps"')
    expect(html).toContain('>[ map ]</a>')
  })
})

describe('MapPlaceLink in a server render', () => {
  const target = { label: 'Fylkingen, Stockholm', lat: 59.3157, lng: 18.0598 }

  it('opens the place’s map from the name itself', () => {
    const html = renderToStaticMarkup(
      <MapPlaceLink name="Fylkingen" target={target} />,
    )
    expect(html).toContain(
      'href="https://www.google.com/maps/search/?api=1&amp;query=59.3157%2C18.0598"',
    )
    expect(html).toContain('>Fylkingen</a>')
  })

  it('bakes in no device scheme and no new tab', () => {
    const html = renderToStaticMarkup(
      <MapPlaceLink name="Fylkingen" target={target} />,
    )
    expect(html).not.toContain('maps.apple.com')
    expect(html).not.toContain('target=')
    expect(html).not.toContain('rel=')
  })

  it('names the link with the place a reader can see', () => {
    const html = renderToStaticMarkup(
      <MapPlaceLink name="Fylkingen" target={target} />,
    )
    expect(html).toContain('aria-label="Fylkingen — open in maps"')
  })

  it('prints a place it cannot locate as plain text', () => {
    const html = renderToStaticMarkup(
      <MapPlaceLink name="Jitsi" target={null} />,
    )
    expect(html).toContain('Jitsi')
    expect(html).not.toContain('<a')
    expect(html).not.toContain('href')
  })

  it('can break a name written without spaces', () => {
    for (const target_ of [target, null]) {
      const html = renderToStaticMarkup(
        <MapPlaceLink name="Fylkingen" target={target_} />,
      )
      expect(html).toContain('wrap-anywhere')
    }
  })
})

describe('the event page links its address lines', () => {
  const source = readFileSync(
    join(resolve(__dirname, '..'), 'routes', 'events.$did.$rkey.tsx'),
    'utf8',
  )

  it('renders MapLink for each place the record names', () => {
    expect(source).toContain('<MapLink')
    expect(source).toContain('addressLines(event.locations)')
    expect(source).not.toContain('event.locations.map')
  })

  it('keeps no inline address paragraph of its own', () => {
    expect(source).not.toContain('l.postalCode')
  })
})
