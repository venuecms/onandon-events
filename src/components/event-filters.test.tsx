import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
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
    onApply: () => {},
    onClear: () => {},
  }

  it('holds the pickers’ shape rather than leaving the row short', () => {
    const pending = renderToStaticMarkup(
      <EventFilters {...props} facets="pending" />,
    )
    // One placeholder per picker — Tag, Artist — at
    // their own `sm:w-44` width, so the row wraps the same way it will once
    // they are real.
    expect(pending.match(/sm:w-44/g)).toHaveLength(2)
    // And no actual control: a disabled picker would be a thing to click at.
    expect(pending).not.toContain('Tag')
  })

  it('offers no pickers once the index is known empty', () => {
    const empty = renderToStaticMarkup(
      <EventFilters {...props} facets="empty" />,
    )
    expect(empty).not.toContain('sm:w-44')
    expect(empty).not.toContain('Tag')
  })
})

// The header's CityFilter is the one place to set a location (and Near Me).
describe('the filter bar once its pickers are ready', () => {
  const html = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <EventFilters
        search={{}}
        facets="ready"
        onApply={() => {}}
        onClear={() => {}}
      />
    </QueryClientProvider>,
  )

  it('offers tag and artist', () => {
    expect(html).toContain('Tag')
    expect(html).toContain('Artist')
  })

  it('puts the pickers and Search on the search box’s own row', () => {
    const form = html.slice(html.indexOf('<form'), html.indexOf('</form>'))
    const order = ['name="q"', 'Tag', 'Artist', 'Search</button>'].map((text) =>
      form.indexOf(text),
    )
    expect(order.every((at) => at >= 0)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })

  it('leaves location, near me and mode out', () => {
    expect(html).not.toContain('Location')
    expect(html).not.toContain('Near Me')
    expect(html).not.toContain('Mode')
  })

  it('leaves the radius to the top bar, beside the location it sizes', () => {
    // The radius picker lives next to the header's CityFilter now (VEN-1047
    // follow-up): it persists with the location selection, so it belongs to
    // the control that owns that selection — not to this bar, where it only
    // appeared once the page's first read had settled the facets.
    const located = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <EventFilters
          search={{ lat: 59.3293, lng: 18.0686, city: 'Stockholm' }}
          facets="ready"
          onApply={() => {}}
          onClear={() => {}}
        />
      </QueryClientProvider>,
    )
    expect(located).not.toContain('Within')
    // The summary line still names the radius in force; that stays.
    expect(located).toContain('within 50 km of')
  })
})
