import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { EventFilters } from './event-filters'

// VEN-996: the feed routes paint before their first page has arrived, so the
// filter bar renders with no total to go on. Five pill-sized pickers arriving
// late push the feed down a screen on a phone (measured: 390px at 390px
// wide), which is the whole reason FacetsState has a third value.
describe('the filter bar while the first page is still reading', () => {
  const props = {
    search: {},
    modes: [],
    onApply: () => {},
    onClear: () => {},
  }

  it('holds the pickers’ shape rather than leaving the row short', () => {
    const pending = renderToStaticMarkup(
      <EventFilters {...props} facets="pending" />,
    )
    // One placeholder per picker — City, Location, Tag, Artist, Mode — at
    // their own `sm:w-44` width, so the row wraps the same way it will once
    // they are real.
    expect(pending.match(/sm:w-44/g)).toHaveLength(5)
    // And no actual control: a disabled picker would be a thing to click at.
    expect(pending).not.toContain('Location')
  })

  it('leaves the row to the geolocation button once the index is known empty', () => {
    const empty = renderToStaticMarkup(
      <EventFilters {...props} facets="empty" />,
    )
    expect(empty).not.toContain('sm:w-44')
    expect(empty).not.toContain('Location')
  })
})
