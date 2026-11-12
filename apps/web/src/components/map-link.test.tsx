import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MapLink, MapPlaceLink } from './map-link'

// VEN-1005. Two things about the link are only checkable by rendering it.
//
// The first is the SSR href. The platform is read off `navigator`, and there
// is exactly one SSR document served to every device — so the markup has to
// carry the platform-neutral destination, and the device-specific one can
// only arrive after hydration. A `geo:` URI baked into the HTML would be a
// dead link on every desktop that never hydrates.
//
// No DOM here, like the rest of the suite: react-dom/server is enough for a
// question about what the server emits, and useHydrated's whole contract is
// that it answers `false` there.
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

  // A new tab belongs to the desktop destination, which is a web page the
  // event page should survive — and the server cannot tell a desktop from a
  // phone. So it emits no new tab either: a tap before hydration navigates
  // in place, which the back button undoes, rather than leaving a phone with
  // the empty tab its map app hand-off abandons. The `_blank` arrives with
  // the platform, after hydration.
  it('asks for no new tab in the markup every device shares', () => {
    const html = renderToStaticMarkup(<MapLink target={target} />)
    expect(html).not.toContain('target=')
    expect(html).not.toContain('rel=')
  })

  // The visible text is the frame's bracket link, which says nothing about
  // *whose* map — the place has to reach assistive tech through the label.
  // And it has to stay out of the DOM text: selecting an address and copying
  // it by hand is what VEN-1005 exists to replace, so the anchor offers no
  // address text to select.
  it('reads as the frame’s bracket link, named for its place', () => {
    const html = renderToStaticMarkup(<MapLink target={target} />)
    expect(html).toContain('aria-label="Fylkingen, Stockholm — open in maps"')
    // `>` then the brackets then `<`: the anchor's text is the frame's
    // [ map ], with nothing appended.
    expect(html).toContain('>[ map ]</a>')
  })
})

// VEN-1055: the place on the heading line, beside the date and the time. The
// same destination as the [ map ] link above — the issue asks for the name to
// open the map — in the heading's own register, and the same SSR contract,
// which is why it is rendered here rather than asserted about the source.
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

  // The same reasoning as MapLink's: one document is served to every device,
  // so the markup carries the platform-neutral href and no new tab.
  it('bakes in no device scheme and no new tab', () => {
    const html = renderToStaticMarkup(
      <MapPlaceLink name="Fylkingen" target={target} />,
    )
    expect(html).not.toContain('maps.apple.com')
    expect(html).not.toContain('target=')
    expect(html).not.toContain('rel=')
  })

  // Named from the visible text, not from `target.label`: the label is the
  // whole joined address, and an accessible name that does not contain the
  // words on screen is one voice control cannot match (WCAG 2.5.3).
  it('names the link with the place a reader can see', () => {
    const html = renderToStaticMarkup(
      <MapPlaceLink name="Fylkingen" target={target} />,
    )
    expect(html).toContain('aria-label="Fylkingen — open in maps"')
  })

  // A record can name a place it cannot send anyone to — a virtual event's
  // `#uri` entry, or the publisher's venue standing in where the record
  // locates nothing. The heading still names it; a link to a map search for
  // "Jitsi" would be worse than no link.
  it('prints a place it cannot locate as plain text', () => {
    const html = renderToStaticMarkup(
      <MapPlaceLink name="Jitsi" target={null} />,
    )
    expect(html).toContain('Jitsi')
    expect(html).not.toContain('<a')
    expect(html).not.toContain('href')
  })

  // The name comes straight off a record, and this is a flex item on the
  // heading line — an unbreakable token is also its minimum width, which is
  // the VEN-990 overflow in a different place.
  it('can break a name written without spaces', () => {
    for (const target_ of [target, null]) {
      const html = renderToStaticMarkup(
        <MapPlaceLink name="Fylkingen" target={target_} />,
      )
      expect(html).toContain('wrap-anywhere')
    }
  })
})

// The regression the issue is about: the address block once rendered with no
// way to a map at all. A refactor that drops the link would pass every unit
// test in links.test.ts, because none of it is reached.
describe('the event page links its address lines', () => {
  const source = readFileSync(
    join(resolve(__dirname, '..'), 'routes', 'events.$did.$rkey.tsx'),
    'utf8',
  )

  it('renders MapLink for each place the record names', () => {
    expect(source).toContain('<MapLink')
    expect(source).toContain('addressLines(event.locations)')
    // And nothing else decides which lines there are, or the projection's
    // fold and dedup would be bypassed.
    expect(source).not.toContain('event.locations.map')
  })

  it('keeps no inline address paragraph of its own', () => {
    // The join MapLink now owns. Re-spelling it here would mean two orders
    // of the same fields, and the one the link sends would stop being the
    // one the viewer read.
    expect(source).not.toContain('l.postalCode')
  })
})
