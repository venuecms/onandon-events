import { Card, CardContent, CardFooter } from '#/components/ui/card'
import {
  ACTIVITY_CARD_SURFACE,
  ACTIVITY_COLUMN_ASIDE,
  AGENDA_COLUMNS,
  DISCOVERY_RAIL_ASIDE,
  EVENT_CARD_BOX,
  EVENT_CARD_SURFACE,
  EVENT_DETAIL_COLUMNS,
  EVENT_GRID,
  LANDING_COLUMNS,
  LANDING_FEED_GRID,
  MAP_FRAME,
  RAIL_PANEL,
  VENUE_COLUMNS,
  VENUE_FEED_GRID,
} from '#/lib/layout'
import { MAX_SUGGESTIONS } from '#/lib/onboarding/suggestions'
import { cn } from '#/lib/utils'
import type { ReactNode } from 'react'

// What a page body looks like before it has arrived (VEN-996). Two moments
// use these, and they are the same picture:
//
//  - A client navigation whose loader hasn't resolved, or whose route chunk
//    is still downloading. The root layout — header, bottom nav, footer —
//    stays mounted across a navigation, so the route's `pendingComponent`
//    paints inside the frame the viewer is already looking at. That is the
//    whole point: the click is acknowledged by the part of the page that
//    changes, and the chrome never blinks.
//  - The SSR stream, before a suspended body resolves. The shell flushes
//    with these in it and React swaps the real markup in over the same
//    connection, so first byte no longer waits on the page's heaviest read.
//
// They are shaped to the layout they replace rather than being a spinner,
// because the swap happens under the viewer's eyes: a placeholder of the
// wrong height moves everything below it (and on the feed, pulls the footer
// up through the fold and back down again). The grid, map frame and landing
// columns come from #/lib/layout so the real layout and the stand-in for it
// cannot drift.

// One shimmering bar. A fill rather than a border: at this size a dashed
// outline reads as a real empty-state panel, which is a different message.
//
// `bg-foreground/10`, not `bg-muted`: the card a bar sits in is `bg-muted`
// too, so a muted bar on it is invisible — the whole placeholder renders as
// one flat rectangle. Ink at low alpha reads on the card and on the paper
// both. Square by default, like everything else in the theme; the round
// ones say so (avatars).
function Bar({ className }: { className?: string }) {
  return (
    <div
      className={cn('rounded-none bg-foreground/10 animate-pulse', className)}
    />
  )
}

// The announcement, and the aria-hidden wrapper every bar sits under.
//
// One `role="status"` per skeleton, holding a named label: a reader told
// "Loading" by six nested regions learns nothing, and a bar count is worse
// than silence. The bars are decoration, so the region's text is the only
// thing in the accessibility tree — which also means the swap to real content
// is announced as a change to this region rather than as an unlabelled block
// of inserted markup.
//
// `className` lands on the inner wrapper, not the region: `sr-only` is
// absolutely positioned and so out of flow, but putting a grid or a gap on
// the same element as the label is still one more thing to get wrong for no
// benefit.
function Placeholder({
  label,
  className,
  children,
}: {
  label: string
  className?: string
  children: ReactNode
}) {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Loading {label}</span>
      <div aria-hidden className={className}>
        {children}
      </div>
    </div>
  )
}

// The same, for one panel inside a section that is already on the page: the
// activity column's items under its own heading, the rail's two panels under
// theirs (VEN-1076). A page is allowed one "Loading …", and these sit either
// in a column whose live region is already reporting the wait (ActivityAside)
// or in a rail that reports nothing at all by design — so no `role="status"`
// here, where a second region would read the same news out twice or invent an
// announcement for a column of suggestions nobody asked for.
//
// The label stays, outside the aria-hidden wrapper. Nothing announces it from
// out here, which is the point; what it buys is that a reader who navigates
// into the section finds out why it holds only a heading. That is the whole
// job the visible "Loading activity…" line used to do.
function PanelPlaceholder({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <>
      <span className="sr-only">Loading {label}</span>
      <div aria-hidden>{children}</div>
    </>
  )
}

// A card's silhouette: the portrait photo well with the date line, title and
// venue line over it. `data-slot` so the skeleton tests can count cards
// without matching on Tailwind classes that are free to change.
function CardBody() {
  return (
    <div
      data-slot="event-card-skeleton"
      className={cn(
        // The same surface the real card wears, from the same constant, or
        // a resolving feed snaps every card from one shape to another.
        'flex flex-col gap-1.5 p-4',
        EVENT_CARD_SURFACE,
        EVENT_CARD_BOX,
      )}
    >
      <Bar className="h-2.5 w-24" />
      <Bar className="mt-1 h-5 w-full" />
      <Bar className="h-5 w-4/5" />
      <Bar className="mt-1 h-3 w-1/2" />
      <div className="mt-auto flex gap-1.5">
        <Bar className="h-4 w-14 rounded-chip" />
        <Bar className="h-4 w-10 rounded-chip" />
      </div>
    </div>
  )
}

function Cards({
  count,
  gridClassName = EVENT_GRID,
}: {
  count: number
  gridClassName?: string
}) {
  return (
    <div className={gridClassName}>
      {Array.from({ length: count }, (_, i) => (
        <CardBody key={i} />
      ))}
    </div>
  )
}

// A section heading over its grid — the shape EventSections produces, so the
// day headings don't appear from nowhere when the real sections land.
function Section({
  count,
  gridClassName,
}: {
  count: number
  gridClassName?: string
}) {
  return (
    <div className="flex flex-col gap-4">
      <Bar className="h-9 w-56 sm:h-12 sm:w-72" />
      <Cards count={count} gridClassName={gridClassName} />
    </div>
  )
}

// The filter control bar's silhouette. Its real height is what the grid below
// it sits on, so leaving it out would move the whole feed — and so would
// reserving more of it than the bar actually fills. Two `sm:w-44` pills for
// the tag and artist pickers came out with them in VEN-1081, and the `w-20`
// one for the Search button went when the button did: on a phone the row is a
// column, so each phantom pill was a 36px band the feed dropped through once
// the real bar landed. What is left is what EventFilters renders
// unconditionally, which is the search box alone.
function FilterBar() {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <Bar className="h-9 w-full sm:w-auto sm:min-w-48 sm:flex-1" />
    </div>
  )
}

// A grid of cards on its own, for a page whose heading and filter bar are
// already painted.
export function EventGridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <Placeholder label="events">
      <Cards count={count} />
    </Placeholder>
  )
}

// The Saved page's agenda (VEN-1032): the day gutter and its rows, on the
// same track as EventAgenda's so the dates don't slide sideways when the
// list lands. Four days of two, which is roughly a screenful — a short
// placeholder collapses the scroll height and bounces the footer.
export function AgendaSkeleton({ days = 4 }: { days?: number }) {
  return (
    <Placeholder label="your saved events" className="flex flex-col gap-6">
      {Array.from({ length: days }, (_, d) => (
        <div key={d} className={AGENDA_COLUMNS}>
          <Bar className="h-6 w-20" />
          <div className="flex flex-col gap-2">
            <Bar className="h-6 w-full max-w-md" />
            <Bar className="h-6 w-full max-w-sm" />
          </div>
        </div>
      ))}
    </Placeholder>
  )
}

// A line or two of body copy — a summary that streams separately from the
// content it describes (the feed's event count, the map's coverage note).
//
// Deliberately *not* a Placeholder: it announces nothing. A page is allowed
// one "Loading …", and the grid or map below this is the thing worth waiting
// for, so a second region here would just make a reader hear the same news
// twice. Pure decoration, hidden outright.
export function TextLinesSkeleton({ widths }: { widths: string[] }) {
  return (
    <div aria-hidden className="flex flex-col gap-1">
      {widths.map((w) => (
        <Bar key={w} className={cn('h-5', w)} />
      ))}
    </div>
  )
}

// The All Events body: the summary line, the filter bar, then a screenful of
// grouped cards. Twelve cards, not one — the first page is a screenful, and a
// short placeholder collapses the scroll height and bounces the footer up the
// page and back down when the real one arrives.
export function FeedSkeleton() {
  return (
    <Placeholder label="events" className="flex flex-col gap-8">
      <Bar className="mt-2 h-4 w-64" />
      <FilterBar />
      <div className="flex flex-col gap-10">
        <Section count={8} />
        <Section count={4} />
      </div>
    </Placeholder>
  )
}

// The whole landing page, on the same grid so nothing moves sideways when it
// lands: the feed in the wide track, the activity column and the discovery
// rail in the two beside it.
//
// All three tracks since VEN-1076. It drew the feed alone until then, which
// was defensible while each side column was only ever painted by a read of
// its own — but this is also the fallback the signed-in feed's boundary
// suspends into, where the activity column arrives *with* the feed in one
// round trip. So the page it stands in for resolved as a feed beside two
// empty columns, and the activity cards, the suggestions and the chips all
// appeared from nowhere a moment later.
//
// On LANDING_FEED_GRID, not EVENT_GRID: the real feed is two across in its
// track (VEN-1032), and a three-across placeholder would re-flow every card
// on the swap — the same drift VEN-1010 fixed between the card and its
// stand-in.
export function ForYouSkeleton({
  // Whether the page under this has a viewer. It decides the rail's track and
  // nothing else: signed in the rows carry a Follow pill and the chips are
  // the large ones the viewer's own tags are drawn on, signed out there is no
  // pill and the index's chips are the small ones (see DiscoveryRail). Both
  // of those hand straight over to the rail's own stand-in, so a wrong guess
  // here is a jump between two placeholders — which is the one jump a
  // placeholder has no excuse for.
  //
  // One flag for both, where the rail decides them from two facts: the viewer
  // for the pill, and whether a feed handed it tags for the chip. Those only
  // disagree when forYouQuery answers signed-out under a signed-in key — a
  // degraded session restore, which already swaps the whole page to the
  // signed-out hero. Eight pixels of chip is not the thing to notice there.
  follows = true,
}: {
  follows?: boolean
} = {}) {
  return (
    <Placeholder label="your feed" className="flex flex-col gap-8">
      <Bar className="h-4 w-72" />
      <div className={LANDING_COLUMNS}>
        <FeedColumnBars />
        {/* Each behind its own column's visibility, from the same constant
            the real aside wears: below lg and xl the grid has no track for
            them, and a stand-in that painted anyway would land under the feed
            as a full-width block on a phone. Shorter than the columns they
            stand in for — the feed beside them is taller than either, so the
            page's scroll height is the feed's, and a placeholder that ran on
            past it would be the one thing here that *does* move. */}
        <div className={ACTIVITY_COLUMN_ASIDE}>
          <ActivityColumnBars rows={ACTIVITY_SKELETON_ROWS} />
        </div>
        <div className={DISCOVERY_RAIL_ASIDE}>
          <FollowSuggestionBars rows={MAX_SUGGESTIONS} follows={follows} />
          <TopicCloudBars chip={follows ? 'h-7' : 'h-5'} />
        </div>
      </div>
    </Placeholder>
  )
}

// The feed column alone, for a filtered read landing beside columns that are
// already painted.
export function FeedColumnSkeleton() {
  return (
    <Placeholder label="your feed">
      <FeedColumnBars />
    </Placeholder>
  )
}

function FeedColumnBars() {
  return <Section count={6} gridClassName={LANDING_FEED_GRID} />
}

// One activity card: the date line with the event's title and venue under it,
// then the face pile and the phrase beside it. On ACTIVITY_CARD_SURFACE, the
// panel the real card wears, so a resolving column doesn't snap from one box
// to another — and `data-slot` so the tests can count rows without matching
// on a class string that holds an arbitrary value.
function ActivityRowBars({ rows }: { rows: number }) {
  return (
    <div className="flex flex-col gap-5">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          data-slot="activity-card-skeleton"
          className={ACTIVITY_CARD_SURFACE}
        >
          <div className="flex flex-col gap-2">
            <Bar className="h-2.5 w-20" />
            <Bar className="h-4 w-full" />
            <Bar className="h-4 w-2/3" />
          </div>
          <div className="flex items-center gap-3">
            <Bar className="size-8 shrink-0 rounded-full" />
            <Bar className="h-4 flex-1" />
          </div>
        </div>
      ))}
    </div>
  )
}

// How many activity cards a column-sized stand-in draws. One number, because
// the two that stand in for the same column hand over to each other: the For
// You page's route fallback paints the track, and then the signed-out
// column's own wait paints the items inside it. Two counts there would grow
// or shrink the column on a skeleton-to-skeleton swap, which is the one jump
// a placeholder has no excuse for.
const ACTIVITY_SKELETON_ROWS = 3

// The column's heading over its items — the shape ActivityFeed produces.
// `h-6` is COLUMN_TITLE's 24px step and not a token line: the heading is real
// markup in every state the column has, so a bar of the wrong height here is
// the one thing on the page that *would* move when the items land.
function ActivityColumnBars({ rows }: { rows: number }) {
  return (
    <div className="flex flex-col gap-4">
      <Bar className="h-6 w-32" />
      <ActivityRowBars rows={rows} />
    </div>
  )
}

// The standalone Activity tab, where the column is the whole page and nothing
// of it has been painted yet — so this reproduces the heading too.
export function ActivitySkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <Placeholder label="activity">
      <ActivityColumnBars rows={rows} />
    </Placeholder>
  )
}

// The items alone, for ActivityFeed's own waiting state: its heading is real
// markup in every state, so reproducing it here would reflow the column when
// the items land. The two self-fetching columns — the signed-out landing
// page's and the event page's account column — read after mount, so this is
// the whole of their first paint, and until VEN-1076 it was the words
// "Loading activity…" where the rest of the app draws the shape of what is
// coming.
export function ActivityItemsSkeleton({
  rows = ACTIVITY_SKELETON_ROWS,
}: {
  rows?: number
}) {
  return (
    <PanelPlaceholder label="activity">
      <ActivityRowBars rows={rows} />
    </PanelPlaceholder>
  )
}

// The discovery rail's Follow Suggestions panel: the heading, then the panel
// with a row per suggestion — the 48px avatar, the name over the city, the
// Follow pill — and the "see all suggestions" footer under them.
//
// Through the real Card and the real RAIL_PANEL rather than a copy of their
// insets: the panel's 24px padding and gaps are the Card's own defaults, and
// a second reading of them is a second thing to keep in step.
function FollowSuggestionBars({
  rows,
  follows,
}: {
  rows: number
  follows: boolean
}) {
  return (
    <div className="flex flex-col gap-3">
      <Bar className="h-6 w-44" />
      <Card className={RAIL_PANEL}>
        <CardContent>
          <div className="flex flex-col gap-6">
            {Array.from({ length: rows }, (_, i) => (
              <div
                key={i}
                data-slot="rail-suggestion-skeleton"
                className="flex items-center gap-4"
              >
                <Bar className="size-12 shrink-0 rounded-full" />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <Bar className="h-4 w-3/4" />
                  <Bar className="h-4 w-1/2" />
                </div>
                {/* The Follow pill's box: `h-9` is the default button size,
                    and square, like the button. Reserved only where the rows
                    will carry one — signed out they do not (see
                    DiscoveryRail), and in a 320px track that pill is most of
                    a hundred pixels the name beside it would otherwise snap
                    wider by. */}
                {follows ? <Bar className="h-9 w-20 shrink-0" /> : null}
              </div>
            ))}
          </div>
        </CardContent>
        {/* The footer's "see all suggestions" is a default-size Button, so
            the box to hold open is 36px however tall the text in it is: a
            20px bar on its own would let the panel grow when the rows land,
            taking the chip cloud below it down the page. */}
        <CardFooter className="justify-center">
          <Bar className="my-2 h-5 w-36" />
        </CardFooter>
      </Card>
    </div>
  )
}

// Chips of uneven width, because that is what a cloud of one-word tags wraps
// to: a block of equal bars reads as a table of something. Ten of them is two
// or three lines in the rail's track, which is a guess and has to be — the
// real cloud is as tall as the feed's own tags come to, and RAIL_TOPIC_PAGE
// caps it at a hundred.
const TOPIC_CHIP_WIDTHS = [
  'w-16',
  'w-24',
  'w-12',
  'w-20',
  'w-28',
  'w-14',
  'w-24',
  'w-16',
  'w-20',
  'w-12',
]

// The rail's "Genres, Artforms & Topics" cloud. `chip` because the two clouds
// it stands in for are not the same size: a signed-in viewer's tags are
// TagChipButtons on TAG_CHIP_LG_CLASS (`text-sm py-1`, 28px), and the index's
// are TagChipLinks at `text-[11px] py-0.5`, 20px.
function TopicCloudBars({ chip }: { chip: string }) {
  return (
    <div className="flex flex-col gap-3">
      <Bar className="h-6 w-56" />
      <div className="flex flex-wrap gap-1.5">
        {TOPIC_CHIP_WIDTHS.map((width, i) => (
          <Bar key={i} className={cn('rounded-chip', chip, width)} />
        ))}
      </div>
    </div>
  )
}

// The rail's two panels on their own, for the rail's own waiting state: it
// fetches both after mount behind DISCOVERY_RAIL_MEDIA, so this is its first
// paint on every page that draws it (VEN-1076 — it was an empty column, and
// the panels appeared from nowhere). Each is exported separately because the
// two reads land separately, and a signed-in viewer's chip cloud comes off
// the feed payload with nothing left to wait for.
export function FollowSuggestionsSkeleton({
  // The panel's own cap, so the chip cloud under it in the rail does not move
  // down when the rows land. The read sends more than that and
  // visibleSuggestions slices to it, so a full panel is the normal case and a
  // short one only happens where the viewer already follows nearly everything
  // on offer.
  rows = MAX_SUGGESTIONS,
  // Whether the rows will carry a Follow pill — they do not signed out.
  follows = true,
}: {
  rows?: number
  follows?: boolean
}) {
  return (
    <PanelPlaceholder label="follow suggestions">
      <FollowSuggestionBars rows={rows} follows={follows} />
    </PanelPlaceholder>
  )
}

// Only ever the index's cloud: the rail waits on a read for this one, and a
// viewer with a feed is handed their own tags with nothing to wait for (see
// DiscoveryRail's `topicsPending`). So the small chip, not the large one.
export function TopicCloudSkeleton() {
  return (
    <PanelPlaceholder label="topics">
      <TopicCloudBars chip="h-5" />
    </PanelPlaceholder>
  )
}

// The whole map page, for the moment before its own component chunk (and
// maplibre, which outweighs the rest of the app) has arrived. The frame is
// the clamp the real map uses, because the map is most of a viewport tall and
// a placeholder of any other height moves everything on the page twice.
export function MapSkeleton() {
  return (
    <Placeholder label="map" className="flex flex-col gap-6">
      <div className="flex flex-col gap-1 pt-2">
        <Bar className="h-8 w-28" />
        <Bar className="h-5 w-64" />
        <Bar className="h-5 w-80" />
      </div>
      <FilterBar />
      <div className={cn(MAP_FRAME, 'bg-card')} />
    </Placeholder>
  )
}

// A single event's page: the back link, the title over the when/where line
// and the action row, then the frame's two columns — description narrow,
// cover wide — on EVENT_DETAIL_COLUMNS, the same grid and the same outer
// gap the page lays them on, so nothing jumps tracks or re-spaces when the
// content arrives (VEN-1037).
export function EventDetailSkeleton() {
  return (
    <Placeholder label="event" className="flex w-full flex-col gap-10 py-4">
      <Bar className="h-4 w-24" />
      {/* Same rhythm as the real header (VEN-1044): gap-4, a 24px
          when-and-where line (text-lg is pinned at 24px), and the pill
          control row on pt-3 — so nothing re-spaces when the content
          arrives. The bars are h-8 because the `pill` button size is
          (VEN-1046); the two have to move together. */}
      <div className="flex flex-col gap-4">
        <Bar className="h-10 w-4/5" />
        <Bar className="h-6 w-1/2" />
        <div className="flex gap-x-8 pt-3">
          <Bar className="h-8 w-32 rounded-full" />
          <Bar className="h-8 w-40 rounded-full" />
        </div>
      </div>
      <div className={EVENT_DETAIL_COLUMNS}>
        {/* The grid's own cells now, not `order` over auto-placement
            (VEN-1046): the real body names a column and a row per cell, and
            a stand-in placed any other way is a stand-in that can land
            somewhere else. Both sit on the first row, so the second one is
            never created and adds no gap below these bars. */}
        <Bar className="aspect-[16/9] w-full lg:col-start-2 lg:row-start-1" />
        <div className="flex flex-col gap-2 lg:col-start-1 lg:row-start-1">
          <Bar className="h-4 w-full" />
          <Bar className="h-4 w-full" />
          <Bar className="h-4 w-2/3" />
        </div>
      </div>
    </Placeholder>
  )
}

// A venue page: the profile header over its two tracks — the first page of
// events (Section, so the day heading doesn't appear from nowhere on the
// swap) and the News rail beside them (VEN-1075). The avatar bar is the
// page's own size-20 circle. The rail's stand-in is a heading over one
// text line, because that *is* the rail's first real paint — the news read
// is primed but not awaited, so the page lands as "Loading news…" and the
// post cards grow in after; card-shaped bars here would collapse on the
// swap and grow back, two jumps where the track promises none.
export function VenueSkeleton() {
  return (
    <Placeholder label="venue" className="flex flex-col gap-8">
      <div className="flex items-center gap-4">
        <Bar className="size-20 rounded-full" />
        <div className="flex flex-col gap-2">
          <Bar className="h-7 w-48" />
          <Bar className="h-4 w-32" />
        </div>
      </div>
      <div className={VENUE_COLUMNS}>
        <Section count={6} gridClassName={VENUE_FEED_GRID} />
        <div className="flex flex-col gap-4">
          <Bar className="h-7 w-24" />
          <Bar className="h-4 w-32" />
        </div>
      </div>
    </Placeholder>
  )
}

// A centred single-column page — onboarding and sign-in, which are a form in
// a narrow panel rather than a list of anything. `width` because the two
// panels are not the same size and each one's own container is what the
// content lands in.
export function PanelSkeleton({
  label,
  width = 'max-w-sm',
}: {
  label: string
  width?: string
}) {
  return (
    <Placeholder
      label={label}
      className={cn('mx-auto flex flex-col gap-6 pt-8', width)}
    >
      <Bar className="h-8 w-2/3" />
      <Bar className="h-4 w-full" />
      <Bar className="h-10 w-full" />
      <Bar className="h-10 w-40" />
    </Placeholder>
  )
}

// The router's backstop, for a route that declares no pendingComponent of its
// own. Deliberately the feed's shape: every page in this app that is worth
// waiting for is a list of events, so the generic case is a better guess than
// a spinner — and a route whose shape differs enough to notice is expected to
// name its own (src/lib/route-streaming.test.ts requires one).
export function PageSkeleton() {
  return (
    <Placeholder label="page" className="flex flex-col gap-8">
      <Bar className="mt-2 h-8 w-48" />
      <Cards count={8} />
    </Placeholder>
  )
}
