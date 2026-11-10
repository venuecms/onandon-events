import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { EventFilters } from './event-filters'
import { DEFAULT_RADIUS_KM } from '#/lib/events/filter'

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
  }
  const html = renderToStaticMarkup(<EventFilters {...props} />)

  it('is the search box, and nothing but', () => {
    expect(html).toContain('name="q"')
  })

  // The box searches as you type, so the button only ever re-asked the
  // question already answered — and it was the widest thing in the row.
  // Enter still submits: with one field that blocks implicit submission and
  // no submit button, the browser submits the form natively, which is what
  // the hidden inputs below are for before hydration.
  it('offers no Search button', () => {
    expect(html).not.toContain('Search</button>')
    expect(html).not.toContain('type="submit"')
  })

  // Clear used to be a button of its own in this row — below the box on a
  // phone, where the row is a column. Every filter it reset has its own way
  // off now: a chip each for tag, artist, location and mode, "Clear
  // location" for the geo triple, and the box's own icon for the query.
  it('offers no Clear button beside the box', () => {
    const filtered = renderToStaticMarkup(
      <EventFilters {...props} search={{ q: 'drone', tag: ['no wave'] }} />,
    )
    expect(filtered).not.toContain('Clear</button>')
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
    expect(located).toContain(`within ${DEFAULT_RADIUS_KM} km of`)
    expect(located).toContain('Clear location')
  })

  // The way off the query is the box's own leading icon, which turns from a
  // magnifying glass into an X once there is something to clear — rather
  // than a second control in the row saying so.
  it('turns the search icon into the way to clear the box', () => {
    expect(html).not.toContain('aria-label="Clear search"')
    const typed = renderToStaticMarkup(
      <EventFilters {...props} search={{ q: 'drone' }} />,
    )
    expect(typed).toContain('aria-label="Clear search"')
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

// The pickers were where an active tag or artist was visible (the trigger's
// summary) and where it came off (their "Clear tag" row). Removing them must
// not leave a filter narrowing the feed with nothing naming it and no way out
// but Clear, which also drops the query, the city and the radius. The same
// went for mode and location, which lost their controls earlier, so the chips
// cover every narrowing filter the box and the location line don't.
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

  // `cleanParam` imposes no length limit, so `?tag=<50k chars>` is a URL
  // anyone can type. The pickers used to bound this with `truncate` inside a
  // fixed-width trigger; printed in full it pushes the feed off the screen
  // (`wrap-anywhere` only stops it going sideways) and hands the button a
  // 50k-character accessible name. Trimmed in JS so the cap covers both.
  it('trims a pathologically long value, label and accessible name alike', () => {
    const long = 'x'.repeat(50_000)
    const html = renderToStaticMarkup(
      <EventFilters {...props} search={{ tag: [long] }} />,
    )
    // Only the chip row: the hidden input still carries the value in full,
    // which is what keeps a native submit from truncating the actual filter.
    const chipRow = html.slice(html.indexOf('</form>'))
    expect(chipRow).toContain('…')
    expect(chipRow).not.toContain('x'.repeat(200))
    expect(html).toContain(`value="${long}"`)
  })

  it('trims on code points, so no half surrogate pair reaches the label', () => {
    // The one BMP character in front is what makes this a real test: each
    // astral code point is two UTF-16 units, so slicing 80 *units* off a
    // string of nothing but pairs happens to land between two of them. Offset
    // by one, a unit-wise cut lands mid-pair and emits a lone surrogate —
    // U+FFFD on screen and in the accessible name alike.
    const value = `a${'🎛'.repeat(100)}`
    const html = renderToStaticMarkup(
      <EventFilters {...props} search={{ tag: [value] }} />,
    )
    const chipRow = html.slice(html.indexOf('</form>'))
    expect(chipRow).not.toContain('�')
    // 80 code points: the 'a' plus 79 whole pairs, none of them halved.
    expect(chipRow).toContain(`a${'🎛'.repeat(79)}…`)
  })

  // Two different filters can hold the same value, and the chips sit in one
  // row with nothing else telling them apart — so the name carries the kind.
  it('tells apart two filters set to the same value', () => {
    const html = renderToStaticMarkup(
      <EventFilters {...props} search={{ tag: ['online'], mode: 'online' }} />,
    )
    expect(html).toContain('aria-label="Remove tag filter online"')
    expect(html).toContain('aria-label="Remove mode filter online"')
  })

  // What each chip removes is asserted by clicking it, which needs a DOM —
  // see event-filters.chips.test.tsx.

  // The one filter this bar can still set keeps its own line, which is a
  // sentence rather than a chip — it names a radius as well as a place.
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
