import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { EventFilters } from './event-filters'
import {
  ActivityItemsSkeleton,
  ActivitySkeleton,
  AgendaSkeleton,
  EventDetailSkeleton,
  EventGridSkeleton,
  FeedSkeleton,
  FollowSuggestionsSkeleton,
  ForYouSkeleton,
  MapSkeleton,
  PageSkeleton,
  TextLinesSkeleton,
  TopicCloudSkeleton,
  VenueSkeleton,
} from './skeletons'
import {
  ACTIVITY_CARD_SURFACE,
  ACTIVITY_COLUMN_ASIDE,
  COLUMN_TITLE_GAP,
  DISCOVERY_RAIL_ASIDE,
  EVENT_CARD_BOX,
  EVENT_CARD_SURFACE,
  AGENDA_COLUMNS,
  EVENT_DETAIL_COLUMNS,
  EVENT_GRID,
  LANDING_COLUMNS,
  LANDING_FEED_GRID,
  MAP_FRAME,
  RAIL_PANEL,
  TITLELESS_COLUMN_OFFSET,
  VENUE_COLUMNS,
  VENUE_FEED_GRID,
} from '#/lib/layout'
import { MAX_SUGGESTIONS } from '#/lib/onboarding/suggestions'
import type { ReactElement } from 'react'

// These stand in for a page body that hasn't arrived — on a client navigation
// while the route's data loads, and in the SSR stream before the suspended
// boundary resolves. Two things have to hold for every one of them, and
// neither is visible in a screenshot:
//
//  - They must occupy the same layout as the content they precede, or the
//    page jumps when it swaps. The grid and map-frame classes are shared
//    constants (#/lib/layout) for exactly that reason, so a change to the
//    real grid can't silently leave a skeleton behind.
//  - They must announce themselves once and then get out of the way. A
//    screen reader hearing the bar count would be told nothing useful, so the
//    bars are aria-hidden under one labelled status region.
const SKELETONS: Array<[string, ReactElement]> = [
  ['PageSkeleton', <PageSkeleton />],
  ['FeedSkeleton', <FeedSkeleton />],
  ['ForYouSkeleton', <ForYouSkeleton />],
  ['ActivitySkeleton', <ActivitySkeleton />],
  ['MapSkeleton', <MapSkeleton />],
  ['EventDetailSkeleton', <EventDetailSkeleton />],
  ['VenueSkeleton', <VenueSkeleton />],
  ['EventGridSkeleton', <EventGridSkeleton />],
  ['AgendaSkeleton', <AgendaSkeleton />],
]

// The other half (VEN-1076): stand-ins for one panel inside a section that is
// already on the page — the activity column's items under its own heading,
// the rail's two panels. They are held to the second rule above and
// deliberately *not* to the first. A page is allowed one "Loading …", and
// these sit inside a column whose live region is already reporting the wait
// (ActivityAside) or inside a rail that reports nothing at all by design, so
// a `role="status"` here would either read the same news out twice or invent
// an announcement for a column of suggestions nobody asked for. The label
// still has to be in the markup: it is not announced from outside a live
// region, but it is what a reader navigating into the section finds instead
// of a heading over nothing.
const PANEL_SKELETONS: Array<[string, ReactElement]> = [
  ['ActivityItemsSkeleton', <ActivityItemsSkeleton />],
  ['FollowSuggestionsSkeleton', <FollowSuggestionsSkeleton />],
  ['TopicCloudSkeleton', <TopicCloudSkeleton />],
]

describe('page skeletons', () => {
  it.each(SKELETONS)('%s announces itself exactly once', (_name, element) => {
    const html = renderToStaticMarkup(element)
    expect(html.match(/role="status"/g)).toHaveLength(1)
    // Named, not just a bare region: "Loading" with no object is what a
    // reader hears on every one of these otherwise.
    expect(html).toMatch(/class="sr-only">Loading [^<]+<\/span>/)
  })

  it.each(SKELETONS)('%s hides its placeholder bars', (_name, element) => {
    const html = renderToStaticMarkup(element)
    // Every animated bar is decoration. One aria-hidden on the wrapper is
    // enough and is what the components do, so the assertion is that no bar
    // is left exposed: the only text in the markup is the status label.
    const text = html.replace(/<[^>]*>/g, '').trim()
    expect(text).toMatch(/^Loading [^<]+$/)
  })

  it('the event grid skeleton lays out on the real grid', () => {
    const html = renderToStaticMarkup(<EventGridSkeleton count={4} />)
    expect(html).toContain(EVENT_GRID)
    // And on the real card's box. The placeholder claimed 3/4 of the column
    // while an imageless card rendered 230px, so a page of them shrank by
    // most of its height on the swap — VEN-1010 made the card's ratio
    // unconditional, and this is the half that keeps the two in step.
    expect(html).toContain(EVENT_CARD_BOX)
    // And on its surface, not just its box: VEN-1030 squared the card and
    // dropped its ring, and a placeholder left rounded and outlined makes
    // every card change shape the moment the feed resolves.
    expect(html).toContain(EVENT_CARD_SURFACE)
    // One card per count, so a caller can match the page it stands in for.
    expect(html.match(/data-slot="event-card-skeleton"/g)).toHaveLength(4)
  })

  it('the event grid skeleton reserves the day heading too', () => {
    // The grid it stands in for is grouped by day, so a placeholder of bare
    // cards puts its first row a title row above the one the feed lands on —
    // and beside the All Events tag cloud, 40px above the cloud's title.
    const html = renderToStaticMarkup(<EventGridSkeleton count={4} />)
    expect(html).toContain(`flex flex-col ${COLUMN_TITLE_GAP}`)
    const heading = html.match(/class="[^"]*animate-pulse[^"]*"/)
    expect(heading?.index).toBeLessThan(html.indexOf(EVENT_GRID))
  })

  it('the event grid skeleton spends a titleless offset the way the feed does', () => {
    // FeedBody wears it in list view only — the grid's day heading is the
    // title row — and a stand-in on the other branch is a 40px jump on swap.
    const offset = (view: 'grid' | 'list') =>
      renderToStaticMarkup(
        <EventGridSkeleton view={view} titleless={TITLELESS_COLUMN_OFFSET} />,
      ).includes(TITLELESS_COLUMN_OFFSET)
    expect(offset('list')).toBe(true)
    expect(offset('grid')).toBe(false)
  })

  it.each(SKELETONS)('%s draws bars you can see', (_name, element) => {
    // A placeholder bar is only a placeholder if it contrasts with what it
    // sits on. The bars were `bg-muted` and the card became `bg-muted` in
    // VEN-1030, so every skeleton rendered as one flat rectangle — visible
    // in a screenshot and in nothing else, since the markup was still
    // right. The fill is the assertion.
    const html = renderToStaticMarkup(element)
    const bars = html.match(/class="[^"]*animate-pulse[^"]*"/g) ?? []
    expect(bars.length).toBeGreaterThan(0)
    for (const bar of bars) {
      expect(bar, 'a bar is filled with its own surface').not.toMatch(
        /\bbg-(muted|card|background)\b/,
      )
    }
  })

  it('the feed skeleton stands in for a full first page', () => {
    // The feed's first page is a screenful; a single placeholder card would
    // collapse the scroll height and bounce the footer up the page.
    const html = renderToStaticMarkup(<FeedSkeleton />)
    expect(html).toContain(EVENT_GRID)
    expect(
      (html.match(/data-slot="event-card-skeleton"/g) ?? []).length,
    ).toBeGreaterThanOrEqual(8)
  })

  // VEN-1081: the skeleton's filter row has to reserve what the bar fills and
  // no more. It held two `sm:w-44` pills for the tag and artist pickers after
  // those were removed, and on a phone the row is a column — so each phantom
  // pill was a 36px band the feed dropped through once the real bar arrived,
  // the same jump the silhouette exists to prevent, only upwards.
  it('stands in for the shape the viewer actually reads', () => {
    for (const [name, element] of [
      ['FeedSkeleton', <FeedSkeleton view="list" />],
      ['VenueSkeleton', <VenueSkeleton view="list" />],
      ['EventGridSkeleton', <EventGridSkeleton view="list" />],
      ['AgendaSkeleton', <AgendaSkeleton view="list" />],
    ] as Array<[string, ReactElement]>) {
      const html = renderToStaticMarkup(element)
      expect(html, name).toContain(AGENDA_COLUMNS)
      expect(html, name).not.toContain('data-slot="event-card-skeleton"')
    }
  })

  it('the saved skeleton stands in for cards once images are on', () => {
    // The other direction of the same rule: an agenda placeholder resolving
    // into a card grid is as much a shape swap as the reverse.
    const html = renderToStaticMarkup(<AgendaSkeleton view="grid" />)
    expect(html).toContain(EVENT_GRID)
    expect(html).toContain('data-slot="event-card-skeleton"')
    expect(html).not.toContain(AGENDA_COLUMNS)
  })

  it('the feed skeleton reserves the filter row the real bar fills', () => {
    const skeleton = renderToStaticMarkup(<FeedSkeleton />)
    const bar = renderToStaticMarkup(
      <EventFilters search={{}} onApply={() => {}} />,
    )
    // The pickers' trigger width is gone from both, and neither reserves it.
    expect(bar).not.toContain('sm:w-44')
    expect(skeleton).not.toContain('sm:w-44')
    // The search box's own min-width, shared by the stand-in and the real one.
    expect(bar).toContain('sm:min-w-48')
    expect(skeleton).toContain('sm:min-w-48')
    // And the Search button's pill went the same way when the button did:
    // the bar is the box alone, so the row has one thing in it to reserve.
    expect(bar).not.toContain('type="submit"')
    expect(skeleton).not.toContain('sm:w-20')
  })

  it('the event page skeleton keeps the two-column body grid', () => {
    // The cover sits in the wide track and the description in the narrow
    // one, from the same constant the route lays them on — a stand-in on
    // its own copy drifts silently, and the cover jumps tracks on the swap
    // (VEN-1037).
    expect(renderToStaticMarkup(<EventDetailSkeleton />)).toContain(
      EVENT_DETAIL_COLUMNS,
    )
  })

  it('the map skeleton reserves the map frame', () => {
    // The map's own height is a viewport clamp, so a skeleton that doesn't
    // reuse it leaves the filter bar jumping by most of a screen.
    expect(renderToStaticMarkup(<MapSkeleton />)).toContain(MAP_FRAME)
  })

  it('a streamed text line announces nothing of its own', () => {
    // One "Loading …" per page: the grid or the map below a summary line is
    // the thing worth waiting for, and a second status region here would
    // just read the same news out twice. Decoration, hidden outright.
    const html = renderToStaticMarkup(<TextLinesSkeleton widths={['w-64']} />)
    expect(html).not.toContain('role="status"')
    expect(html).toContain('aria-hidden')
    expect(html.replace(/<[^>]*>/g, '')).toBe('')
  })

  it('the For You skeleton keeps the landing page column grid', () => {
    // The activity column sits in the second track and the discovery rail in
    // the third. A fallback that laid the feed out full-width would move both
    // sideways when the feed lands.
    const html = renderToStaticMarkup(<ForYouSkeleton />)
    expect(html).toContain(LANDING_COLUMNS)
    // And the feed's own grid is the landing one, two across — not
    // EVENT_GRID's three, which is the full-width feed's. A placeholder on
    // the wrong one re-flows every card on the swap (VEN-1032).
    expect(html).toContain(LANDING_FEED_GRID)
    expect(html).not.toContain(EVENT_GRID)
  })

  it('the For You skeleton fills all three of those tracks', () => {
    // VEN-1076: it reserved the grid and then drew in one track of it, so the
    // page it stands in for arrived as a feed beside two empty columns and
    // the activity feed, the suggestions and the chips all appeared from
    // nowhere. The two side tracks are now drawn too.
    const html = renderToStaticMarkup(<ForYouSkeleton />)
    // Each behind its own column's visibility, from the same constant the
    // aside wears: at a phone width neither column exists, and a stand-in
    // that painted anyway would land under the feed as a full-width block.
    expect(html).toContain(ACTIVITY_COLUMN_ASIDE)
    expect(html).toContain(DISCOVERY_RAIL_ASIDE)
    // And on the real shapes: an activity card's panel, and the rail's
    // flattened Card.
    expect(html).toContain(ACTIVITY_CARD_SURFACE)
    expect(html).toContain(RAIL_PANEL)
  })

  it.each(PANEL_SKELETONS)(
    '%s leaves the announcing to the section around it',
    (_name, element) => {
      const html = renderToStaticMarkup(element)
      expect(html).not.toContain('role="status"')
      // Still named, and still the only text in the markup: the bars are
      // decoration under one aria-hidden wrapper, exactly as above.
      expect(html).toMatch(/class="sr-only">Loading [^<]+<\/span>/)
      expect(html.replace(/<[^>]*>/g, '').trim()).toMatch(/^Loading [^<]+$/)
    },
  )

  it.each(PANEL_SKELETONS)('%s draws bars you can see', (_name, element) => {
    // Same rule as the page skeletons: a bar filled with the surface it sits
    // on renders the whole placeholder as one flat rectangle.
    const html = renderToStaticMarkup(element)
    const bars = html.match(/class="[^"]*animate-pulse[^"]*"/g) ?? []
    expect(bars.length).toBeGreaterThan(0)
    for (const bar of bars) {
      expect(bar, 'a bar is filled with its own surface').not.toMatch(
        /\bbg-(muted|card|background)\b/,
      )
    }
  })

  it('the activity items skeleton stands in for cards, not for a line of text', () => {
    // It replaced the words "Loading activity…" (VEN-1076), which is what the
    // column showed while the heaviest read in the app ran — so the shape has
    // to be the cards that are coming, on the panel they wear, or the column
    // grows by most of its height on the swap.
    const html = renderToStaticMarkup(<ActivityItemsSkeleton rows={3} />)
    expect(html).toContain(ACTIVITY_CARD_SURFACE)
    // One row per count, so a caller can match the column it stands in for.
    // By data-slot, like the event card's, rather than by counting the class
    // string: that one holds an arbitrary value and is not a regex.
    expect(html.match(/data-slot="activity-card-skeleton"/g)).toHaveLength(3)
    // No heading of its own: ActivityFeed keeps its real one in every state,
    // and a second one would reflow the column when the items land.
    expect(html).not.toContain('Activity Feed')
  })

  it('the follow suggestions skeleton reserves the rail panel', () => {
    // The rail's rows are a read after mount behind DISCOVERY_RAIL_MEDIA, so
    // this is the panel's whole first paint. On the real Card, flattened by
    // the same constant, so the insets and the 48px rows are the ones the
    // suggestions land in.
    const html = renderToStaticMarkup(<FollowSuggestionsSkeleton rows={2} />)
    expect(html).toContain(RAIL_PANEL)
    expect(html.match(/data-slot="rail-suggestion-skeleton"/g)).toHaveLength(2)
  })

  it('reserves a full panel of suggestions, and the same activity column twice', () => {
    // Both are hand-offs between a stand-in and what replaces it, and both go
    // wrong the same way. The panel sits above the chip cloud in the rail, so
    // a short one moves the cloud down when the rows land; and the two
    // skeletons for the activity column follow one another — ForYouSkeleton
    // paints the track, then the signed-out column's own wait paints the
    // items in it — so a disagreement there is a jump between two
    // placeholders.
    const rail = renderToStaticMarkup(<FollowSuggestionsSkeleton />)
    expect(rail.match(/data-slot="rail-suggestion-skeleton"/g)).toHaveLength(
      MAX_SUGGESTIONS,
    )
    const landing = renderToStaticMarkup(<ForYouSkeleton />)
    const column = renderToStaticMarkup(<ActivityItemsSkeleton />)
    const count = (html: string) =>
      html.match(/data-slot="activity-card-skeleton"/g)?.length ?? 0
    expect(count(landing)).toBe(count(column))
    expect(count(landing)).toBeGreaterThan(0)
    // And the rail's track is the panel at full height there too.
    expect(landing.match(/data-slot="rail-suggestion-skeleton"/g)).toHaveLength(
      MAX_SUGGESTIONS,
    )
  })

  it('draws the rail track for the viewer the page under it has', () => {
    // Same hand-off, one step further out: this track is replaced by
    // DiscoveryRail's own stand-in, and that one draws no Follow pill and
    // small chips for a viewer with no feed. Guessing would put a jump
    // between two placeholders.
    const signedIn = renderToStaticMarkup(<ForYouSkeleton follows />)
    const signedOut = renderToStaticMarkup(<ForYouSkeleton follows={false} />)
    const rows = (html: string) =>
      html.slice(html.indexOf('data-slot="rail-suggestion-skeleton"'))
    // The pill is `h-9 w-20`, the only bar in a row that is neither the
    // avatar nor a line of text.
    expect(rows(signedIn)).toContain('h-9 w-20')
    expect(rows(signedOut)).not.toContain('h-9 w-20')
    // TAG_CHIP_LG_CLASS is 28px against the small chip's 20.
    expect(signedIn).toContain('rounded-chip h-7')
    expect(signedOut).toContain('rounded-chip h-5')
    // And the signed-out track is what TopicCloudSkeleton hands over to.
    expect(renderToStaticMarkup(<TopicCloudSkeleton />)).toContain(
      'rounded-chip h-5',
    )
  })

  it('the venue skeleton keeps the venue page’s two tracks', () => {
    // The News rail sits in the second track (VEN-1075). A fallback that
    // laid the cards out full-width — or on EVENT_GRID's earlier third
    // column — would re-flow the whole feed sideways when the page lands.
    const html = renderToStaticMarkup(<VenueSkeleton />)
    expect(html).toContain(VENUE_COLUMNS)
    // Not the landing frame, which VENUE_COLUMNS is a literal prefix of —
    // a `toContain` alone would stay green on a skeleton that grew the
    // landing page's xl third track, a column the venue page has no
    // content for.
    expect(html).not.toContain(LANDING_COLUMNS)
    expect(html).toContain(VENUE_FEED_GRID)
    expect(html).not.toContain(EVENT_GRID)
  })
})
