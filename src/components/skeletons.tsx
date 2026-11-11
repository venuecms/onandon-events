import { Card, CardContent, CardFooter } from '#/components/ui/card'
import {
  ACTIVITY_CARD_SURFACE,
  ACTIVITY_COLUMN_ASIDE,
  AGENDA_COLUMNS,
  COLUMN_TITLE_GAP,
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
import { useTranslate } from '#/lib/i18n/context'
import type { ReactNode } from 'react'
import type { PlainMessageKey } from '#/lib/i18n/messages'

// What a page body looks like before it has arrived (VEN-996): a client
// navigation whose loader hasn't resolved or whose route chunk is still
// downloading, and the SSR stream before a suspended body resolves.
//
// Shaped to the layout they replace rather than being a spinner, because the swap
// happens under the viewer's eyes: a placeholder of the wrong height moves
// everything below it. The grid, map frame and landing columns come from
// #/lib/layout so the real layout and the stand-in for it cannot drift.

// One shimmering bar. `bg-foreground/10`, not `bg-muted`: the card a bar sits in
// is `bg-muted` too, so a muted bar on it is invisible and the whole placeholder
// renders as one flat rectangle.
function Bar({ className }: { className?: string }) {
  return (
    <div
      className={cn('rounded-none bg-foreground/10 animate-pulse', className)}
    />
  )
}

// One `role="status"` per skeleton, holding a named label: a reader told
// "Loading" by six nested regions learns nothing, and a bar count is worse than
// silence. The bars are decoration, so the region's text is the only thing in the
// accessibility tree — which also makes the swap to real content read as a change
// to this region rather than an unlabelled block of inserted markup.
function Placeholder({
  label,
  className,
  children,
}: {
  // The key for what is loading, not the words (VEN-1096): these are
  // module-level components rendered by route `pendingComponent`s, and
  // `PlainMessageKey` is what lets the label be translated here at render.
  label: PlainMessageKey
  className?: string
  children: ReactNode
}) {
  const t = useTranslate()
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">
        {t('skeleton.loading', { what: t(label) })}
      </span>
      <div aria-hidden className={className}>
        {children}
      </div>
    </div>
  )
}

// The same, for one panel inside a section already on the page (VEN-1076). A page
// is allowed one "Loading …", and these sit either in a column whose live region
// already reports the wait or in a rail that reports nothing at all by design — so
// no `role="status"` here. The label stays, outside the aria-hidden wrapper, so a
// reader who navigates in finds out why the section holds only a heading.
function PanelPlaceholder({
  label,
  children,
}: {
  label: PlainMessageKey
  children: ReactNode
}) {
  const t = useTranslate()
  return (
    <>
      <span className="sr-only">
        {t('skeleton.loading', { what: t(label) })}
      </span>
      <div aria-hidden>{children}</div>
    </>
  )
}

// A card's silhouette. `data-slot` so the skeleton tests can count cards without
// matching on Tailwind classes that are free to change.
function CardBody() {
  return (
    <div
      data-slot="event-card-skeleton"
      className={cn(
        // The same surface the real card wears, from the same constant, or a
        // resolving feed snaps every card from one shape to another.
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

// A section heading over its grid — the shape EventSections produces, so the day
// headings don't appear from nowhere when the real sections land. `h-6` is the day
// heading's real height: it is set in COLUMN_TITLE, 24px, like the headings the two
// columns beside this one wear. It stood at `h-9 sm:h-12` from when the sections
// were `text-4xl/5xl`, which left the skeleton's first card row 24px below the one
// the real sections land on — and 24px out of line with the activity column at lg+.
function Section({
  count,
  gridClassName,
}: {
  count: number
  gridClassName?: string
}) {
  return (
    <div className={`flex flex-col ${COLUMN_TITLE_GAP}`}>
      <Bar className="h-6 w-56 sm:w-72" />
      <Cards count={count} gridClassName={gridClassName} />
    </div>
  )
}

// The filter control bar's silhouette. Its real height is what the grid below it
// sits on, so leaving it out would move the whole feed — and so would reserving
// more than the bar fills: the phantom pills for the pickers VEN-1081 removed were
// a 36px band the feed dropped through on a phone, where the row is a column. What
// is left is what EventFilters renders unconditionally.
function FilterBar() {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <Bar className="h-9 w-full sm:w-auto sm:min-w-48 sm:flex-1" />
    </div>
  )
}

export function EventGridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <Placeholder label="skeleton.events">
      <Cards count={count} />
    </Placeholder>
  )
}

// The Saved page's agenda (VEN-1032), on the same gutter track as EventAgenda's.
// Four days of two, which is roughly a screenful — a short placeholder collapses
// the scroll height and bounces the footer.
export function AgendaSkeleton({ days = 4 }: { days?: number }) {
  return (
    <Placeholder label="skeleton.savedEvents" className="flex flex-col gap-6">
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

// A line or two of body copy. Deliberately *not* a Placeholder: a page is allowed
// one "Loading …", and the grid or map below this is the thing worth waiting for,
// so a second region here would make a reader hear the same news twice.
export function TextLinesSkeleton({ widths }: { widths: string[] }) {
  return (
    <div aria-hidden className="flex flex-col gap-1">
      {widths.map((w) => (
        <Bar key={w} className={cn('h-5', w)} />
      ))}
    </div>
  )
}

// The All Events body. Twelve cards, not one — the first page is a screenful, and
// a short placeholder collapses the scroll height and bounces the footer up the
// page and back down when the real one arrives.
export function FeedSkeleton() {
  return (
    <Placeholder label="skeleton.events" className="flex flex-col gap-8">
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
// lands. All three tracks since VEN-1076: it drew the feed alone until then, which
// was defensible while each side column was only ever painted by a read of its own
// — but this is also the fallback the signed-in feed's boundary suspends into,
// where the activity column arrives *with* the feed in one round trip.
//
// On LANDING_FEED_GRID, not EVENT_GRID: the real feed is two across in its track
// (VEN-1032), and a three-across placeholder would re-flow every card on the swap.
export function ForYouSkeleton({
  // Whether the page under this has a viewer. It decides the rail's track and
  // nothing else, and both of those facts hand straight over to the rail's own
  // stand-in — so a wrong guess here is a jump between two placeholders. One flag
  // where the rail decides from two, which only disagree when forYouQuery answers
  // signed-out under a signed-in key, and that already swaps the whole page.
  follows = true,
}: {
  follows?: boolean
} = {}) {
  return (
    <Placeholder label="skeleton.feed" className="flex flex-col gap-8">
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

export function FeedColumnSkeleton() {
  return (
    <Placeholder label="skeleton.feed">
      <FeedColumnBars />
    </Placeholder>
  )
}

// The Earlier section resolving under its own boundary below the feed
// (VEN-1103). A panel inside the column whose live region already reported the
// wait, so PanelPlaceholder; one section of two cards, the shape the first page
// usually lands as.
export function EarlierSectionSkeleton() {
  return (
    <PanelPlaceholder label="when.earlier">
      <Section count={2} gridClassName={LANDING_FEED_GRID} />
    </PanelPlaceholder>
  )
}

function FeedColumnBars() {
  return <Section count={6} gridClassName={LANDING_FEED_GRID} />
}

// One activity card. On ACTIVITY_CARD_SURFACE, the panel the real card wears, so
// a resolving column doesn't snap from one box to another — and `data-slot` so the
// tests can count rows without matching on a class string.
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

// How many activity cards a column-sized stand-in draws. One number, because the
// two that stand in for the same column hand over to each other, and two counts
// would grow or shrink the column on a skeleton-to-skeleton swap.
const ACTIVITY_SKELETON_ROWS = 3

// The column's heading over its items. `h-6` is COLUMN_TITLE's 24px step and not
// a token line: the heading is real markup in every state the column has, so a bar
// of the wrong height here is the one thing that *would* move when the items land.
// The gap under it is the real column's for the same reason.
function ActivityColumnBars({ rows }: { rows: number }) {
  return (
    <div className={`flex flex-col ${COLUMN_TITLE_GAP}`}>
      <Bar className="h-6 w-32" />
      <ActivityRowBars rows={rows} />
    </div>
  )
}

// The standalone Activity tab, where the column is the whole page, so this
// reproduces the heading too.
export function ActivitySkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <Placeholder label="skeleton.activity">
      <ActivityColumnBars rows={rows} />
    </Placeholder>
  )
}

// The items alone, for ActivityFeed's own waiting state: its heading is real
// markup in every state, so reproducing it here would reflow the column when the
// items land. The two self-fetching columns read after mount, so this is the whole
// of their first paint (VEN-1076).
export function ActivityItemsSkeleton({
  rows = ACTIVITY_SKELETON_ROWS,
}: {
  rows?: number
}) {
  return (
    <PanelPlaceholder label="skeleton.activity">
      <ActivityRowBars rows={rows} />
    </PanelPlaceholder>
  )
}

// The discovery rail's Follow Suggestions panel. Through the real Card and the
// real RAIL_PANEL rather than a copy of their insets: the panel's 24px padding and
// gaps are the Card's own defaults, and a second reading of them is a second thing
// to keep in step.
function FollowSuggestionBars({
  rows,
  follows,
}: {
  rows: number
  follows: boolean
}) {
  return (
    <div className={`flex flex-col ${COLUMN_TITLE_GAP}`}>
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

// Chips of uneven width, because that is what a cloud of one-word tags wraps to: a
// block of equal bars reads as a table of something. Ten of them is two or three
// lines in the rail's track, which is a guess and has to be.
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

// `chip` because the two clouds it stands in for are not the same size: a
// signed-in viewer's tags are on TAG_CHIP_LG_CLASS (28px) and the index's are at
// `text-[11px] py-0.5`, 20px.
function TopicCloudBars({ chip }: { chip: string }) {
  return (
    <div className={`flex flex-col ${COLUMN_TITLE_GAP}`}>
      <Bar className="h-6 w-56" />
      <div className="flex flex-wrap gap-1.5">
        {TOPIC_CHIP_WIDTHS.map((width, i) => (
          <Bar key={i} className={cn('rounded-chip', chip, width)} />
        ))}
      </div>
    </div>
  )
}

// The rail's two panels on their own, for its own waiting state: it fetches both
// after mount behind DISCOVERY_RAIL_MEDIA, so this is its first paint on every
// page that draws it (VEN-1076). Each is exported separately because the two reads
// land separately, and a signed-in viewer's chip cloud comes off the feed payload
// with nothing left to wait for.
export function FollowSuggestionsSkeleton({
  // The panel's own cap, so the chip cloud under it in the rail does not move down
  // when the rows land. The read sends more than that and visibleSuggestions slices
  // to it, so a full panel is the normal case.
  rows = MAX_SUGGESTIONS,
  // Whether the rows will carry a Follow pill — they do not signed out.
  follows = true,
}: {
  rows?: number
  follows?: boolean
}) {
  return (
    <PanelPlaceholder label="skeleton.followSuggestions">
      <FollowSuggestionBars rows={rows} follows={follows} />
    </PanelPlaceholder>
  )
}

// Only ever the index's cloud: the rail waits on a read for this one, where a
// viewer with a feed is handed their own tags with nothing to wait for. So the
// small chip, not the large one.
export function TopicCloudSkeleton() {
  return (
    <PanelPlaceholder label="skeleton.topics">
      <TopicCloudBars chip="h-5" />
    </PanelPlaceholder>
  )
}

// The whole map page, for the moment before its own component chunk (and
// maplibre, which outweighs the rest of the app) has arrived. The frame is the
// clamp the real map uses, because the map is most of a viewport tall and a
// placeholder of any other height moves everything on the page twice.
export function MapSkeleton() {
  return (
    <Placeholder label="skeleton.map" className="flex flex-col gap-6">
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

// A single event's page, on EVENT_DETAIL_COLUMNS — the same grid and the same
// outer gap the page lays its two columns on, so nothing jumps tracks or re-spaces
// when the content arrives (VEN-1037).
export function EventDetailSkeleton() {
  return (
    <Placeholder
      label="skeleton.event"
      className="flex w-full flex-col gap-10 py-4"
    >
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

// A venue page: the profile header over its two tracks (VEN-1075). The rail's
// stand-in is a heading over one text line, because that *is* the rail's first real
// paint — the news read is primed but not awaited, so the page lands as "Loading
// news…" and the post cards grow in after. Card-shaped bars here would collapse on
// the swap and grow back.
export function VenueSkeleton() {
  return (
    <Placeholder label="skeleton.venue" className="flex flex-col gap-8">
      <div className="flex items-center gap-4">
        <Bar className="size-20 rounded-full" />
        <div className="flex flex-col gap-2">
          <Bar className="h-7 w-48" />
          <Bar className="h-4 w-32" />
        </div>
      </div>
      <div className={VENUE_COLUMNS}>
        <Section count={6} gridClassName={VENUE_FEED_GRID} />
        <NewsColumnBars />
      </div>
    </Placeholder>
  )
}

// The News rail's heading over its first line. Its own component for the same
// reason the other column bars are: `h-6` is COLUMN_TITLE's 24px, and the `h-7` it
// stood at reserved 4px more than the real heading fills — enough to sit off the
// feed's Section beside it and to drop when the real one lands.
function NewsColumnBars() {
  return (
    <div className={`flex flex-col ${COLUMN_TITLE_GAP}`}>
      <Bar className="h-6 w-24" />
      <Bar className="h-4 w-32" />
    </div>
  )
}

// A centred single-column page — onboarding and sign-in, which are a form in a
// narrow panel rather than a list of anything. `width` because the two panels are
// not the same size.
export function PanelSkeleton({
  label,
  width = 'max-w-sm',
}: {
  label: PlainMessageKey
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

// The router's backstop, for a route that declares no pendingComponent of its own.
// Deliberately the feed's shape: every page in this app worth waiting for is a list
// of events, and a route whose shape differs enough to notice is expected to name
// its own (src/lib/route-streaming.test.ts requires one).
export function PageSkeleton() {
  return (
    <Placeholder label="skeleton.page" className="flex flex-col gap-8">
      <Bar className="mt-2 h-8 w-48" />
      <Cards count={8} />
    </Placeholder>
  )
}
