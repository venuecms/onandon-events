import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { EventFilters } from './event-filters'
import { DEFAULT_RADIUS_KM } from '#/lib/events/filter'

describe('the filter bar', () => {
  const props = {
    search: {},
    onApply: () => {},
  }
  const html = renderToStaticMarkup(<EventFilters {...props} />)

  it('is the search box, and nothing but', () => {
    expect(html).toContain('name="q"')
  })

  it('offers no Search button', () => {
    expect(html).not.toContain('Search</button>')
    expect(html).not.toContain('type="submit"')
  })

  it('offers no Clear button beside the box', () => {
    const filtered = renderToStaticMarkup(
      <EventFilters {...props} search={{ q: 'drone', tag: ['no wave'] }} />,
    )
    expect(filtered).not.toContain('Clear</button>')
  })

  it('offers no tag or artist picker', () => {
    expect(html).not.toContain('Tag')
    expect(html).not.toContain('Artist')
    expect(html).not.toContain('sm:w-44')
  })

  it('needs nothing from the page to render its full self', () => {
    expect(html).not.toContain('animate-pulse')
  })

  it('leaves location, near me, radius and mode out', () => {
    expect(html).not.toContain('Location')
    expect(html).not.toContain('Near Me')
    expect(html).not.toContain('Within')
    expect(html).not.toContain('Mode')
  })

  it('still names the radius in force and offers the way out of it', () => {
    const located = renderToStaticMarkup(
      <EventFilters
        {...props}
        search={{ lat: 59.3293, lng: 18.0686, city: 'Stockholm' }}
      />,
    )
    expect(located).toContain(`within ${DEFAULT_RADIUS_KM} km of`)
    expect(located).toContain('Clear location')
  })

  it('turns the search icon into the way to clear the box', () => {
    expect(html).not.toContain('aria-label="Clear search"')
    const typed = renderToStaticMarkup(
      <EventFilters {...props} search={{ q: 'drone' }} />,
    )
    expect(typed).toContain('aria-label="Clear search"')
  })

  it('carries a tag filter it can no longer set', () => {
    const tagged = renderToStaticMarkup(
      <EventFilters {...props} search={{ tag: ['drone'], artist: 'kali' }} />,
    )
    expect(tagged).toContain('name="tag"')
    expect(tagged).toContain('value="drone"')
    expect(tagged).toContain('name="artist"')
  })

  // A submit before hydration rebuilds the whole query from these controls, so
  // a page param missing here is a page param the search drops.
  it('carries the page’s own params through the same submit', () => {
    const carried = renderToStaticMarkup(
      <EventFilters {...props} carryParams={{ following: 'true' }} />,
    )
    expect(carried).toContain('name="following"')
    expect(carried).toContain('value="true"')
    expect(html).not.toContain('name="following"')
  })

  it('drops a geo param a page tries to carry (VEN-1085)', () => {
    const located = renderToStaticMarkup(
      <EventFilters
        {...props}
        carryParams={{ city: 'Stockholm', lat: '59.3293', following: 'true' }}
      />,
    )
    expect(located).not.toContain('name="city"')
    expect(located).not.toContain('name="lat"')
    expect(located).toContain('name="following"')
  })

  it('lets no carried param shadow a filter and be submitted twice', () => {
    const shadowed = renderToStaticMarkup(
      <EventFilters
        {...props}
        search={{ tag: ['drone'] }}
        carryParams={{ q: 'hijack', tag: 'hijack', following: 'true' }}
      />,
    )
    expect(shadowed).not.toContain('hijack')
    expect(shadowed.match(/name="tag"/g)).toHaveLength(1)
    expect(shadowed).toContain('name="following"')
  })
})

describe('the chips for filters with no control', () => {
  const props = { onApply: () => {} }

  it('names each set value and offers to remove it on its own', () => {
    const html = renderToStaticMarkup(
      <EventFilters
        {...props}
        search={{ tag: ['drone', 'no wave'], artist: 'Kali Malone' }}
      />,
    )
    expect(html).toContain('drone')
    expect(html).toContain('no wave')
    expect(html).toContain('Kali Malone')
    expect(html).toContain('aria-label="Remove tag filter drone"')
    expect(html).toContain('aria-label="Remove tag filter no wave"')
    expect(html).toContain('aria-label="Remove artist filter Kali Malone"')
  })

  it('says nothing when neither is set', () => {
    const html = renderToStaticMarkup(<EventFilters {...props} search={{}} />)
    expect(html).not.toContain('aria-label="Remove')
  })

  it('names the location and mode filters too, which also have no control', () => {
    const html = renderToStaticMarkup(
      <EventFilters
        {...props}
        search={{ location: 'Inkonst', mode: 'online' }}
      />,
    )
    expect(html).toContain('aria-label="Remove location filter Inkonst"')
    expect(html).toContain('aria-label="Remove mode filter online"')
  })

  it('trims a pathologically long value, label and accessible name alike', () => {
    const long = 'x'.repeat(50_000)
    const html = renderToStaticMarkup(
      <EventFilters {...props} search={{ tag: [long] }} />,
    )
    const chipRow = html.slice(html.indexOf('</form>'))
    expect(chipRow).toContain('…')
    expect(chipRow).not.toContain('x'.repeat(200))
    expect(html).toContain(`value="${long}"`)
  })

  it('trims on code points, so no half surrogate pair reaches the label', () => {
    // The leading BMP char offsets the surrogate pairs, so a UTF-16 unit cut
    // would split one.
    const value = `a${'🎛'.repeat(100)}`
    const html = renderToStaticMarkup(
      <EventFilters {...props} search={{ tag: [value] }} />,
    )
    const chipRow = html.slice(html.indexOf('</form>'))
    expect(chipRow).not.toContain('�')
    expect(chipRow).toContain(`a${'🎛'.repeat(79)}…`)
  })

  it('tells apart two filters set to the same value', () => {
    const html = renderToStaticMarkup(
      <EventFilters {...props} search={{ tag: ['online'], mode: 'online' }} />,
    )
    expect(html).toContain('aria-label="Remove tag filter online"')
    expect(html).toContain('aria-label="Remove mode filter online"')
  })

  it('leaves the location line to say its own piece', () => {
    const html = renderToStaticMarkup(
      <EventFilters
        {...props}
        search={{ tag: ['drone'], lat: 59.3293, lng: 18.0686, city: 'Oslo' }}
      />,
    )
    expect(html).toContain('aria-label="Remove tag filter drone"')
    expect(html).toContain(`within ${DEFAULT_RADIUS_KM} km of`)
    expect(html).toContain('Clear location')
  })
})
