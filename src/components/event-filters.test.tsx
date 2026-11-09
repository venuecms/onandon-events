import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { EventFilters } from './event-filters'

// VEN-1081: the bar is the search box and nothing else. The tag and artist
// pickers are gone — the `q` box already matches both, since the Postgres
// haystack is built from eventTokens, which carries tags and artist names
// (asserted in src/lib/events/text.test.ts). A picker only offered a second,
// narrower way to ask the same question, and the pair of them cost the row two
// pill-sized controls that arrived late and pushed the feed down a screen on a
// phone. The tag cloud on For You (DiscoveryRail's FeedTopics) is the one place
// that still offers tags as a thing to press, which is what it is good at.
describe('the filter bar', () => {
  const props = {
    search: {},
    onApply: () => {},
    onClear: () => {},
  }
  const html = renderToStaticMarkup(<EventFilters {...props} />)

  it('offers the search box and Search', () => {
    expect(html).toContain('name="q"')
    expect(html).toContain('Search</button>')
  })

  it('offers no tag or artist picker', () => {
    expect(html).not.toContain('Tag')
    expect(html).not.toContain('Artist')
    // The pickers' own trigger width, which the pending silhouette borrowed:
    // neither the controls nor a placeholder for them is left in the row.
    expect(html).not.toContain('sm:w-44')
  })

  it('needs nothing from the page to render its full self', () => {
    // It used to wait on the first page's total to know whether to offer the
    // pickers, so the bar had a pending shape and all three callers had to
    // supply one. With them gone there is no such state: this render is handed
    // no feed data at all and is already final.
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
    expect(located).toContain('within 50 km of')
    expect(located).toContain('Clear location')
  })

  // A tag set from the cloud, or from a shared link, still filters: only the
  // way to *pick* one here is gone. The hidden inputs are what carry it
  // through a pre-hydration native submit, so this is also the assertion that
  // searching from the box keeps the tag rather than dropping it.
  it('carries a tag filter it can no longer set', () => {
    const tagged = renderToStaticMarkup(
      <EventFilters {...props} search={{ tag: ['drone'], artist: 'kali' }} />,
    )
    expect(tagged).toContain('name="tag"')
    expect(tagged).toContain('value="drone"')
    expect(tagged).toContain('name="artist"')
  })
})
