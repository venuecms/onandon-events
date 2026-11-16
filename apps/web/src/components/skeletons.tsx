import { Card, CardContent, CardFooter } from '#/components/ui/card'
import {
  ACTIVITY_CARD_SURFACE,
  ACTIVITY_COLUMN_ASIDE,
  AGENDA_COLUMNS,
  AGENDA_GAP,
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
import { DEFAULT_FEED_VIEW } from '#/lib/curation/feed-view'
import type { ReactNode } from 'react'
import type { FeedView } from '#/lib/curation/feed-view'
import type { PlainMessageKey } from '#/lib/i18n/messages'

// What a page body looks like before it has arrived, shaped to the layout it
// replaces rather than being a spinner, because the swap happens under the
// viewer's eyes: a placeholder of the wrong height moves everything below it.
// The grid, map frame and columns come from #/lib/layout.

// `bg-foreground/10`, not `bg-muted`: the card a bar sits in is `bg-muted` too,
// so a muted bar on it is invisible and the whole placeholder renders as one
// flat rectangle.
function Bar({ className }: { className?: string }) {
  return (
    <div
      className={cn('rounded-none bg-foreground/10 animate-pulse', className)}
    />
  )
}

// One `role="status"` per skeleton, holding a named label: a reader told
// "Loading" by six nested regions learns nothing. The bars are decoration, so
// the region's text is the only thing in the accessibility tree.
function Placeholder({
  label,
  className,
  children,
}: {
  // The key for what is loading, not the words: these are rendered by route
  // `pendingComponent`s, and `PlainMessageKey` is what lets the label be
  // translated here at render.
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

// The same, for one panel inside a section already on the page. A page is
// allowed one "Loading …", and these sit either in a column whose live region
// already reports the wait or in a rail that reports nothing at all by design —
// so no `role="status"`, but the label stays outside aria-hidden.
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

// `data-slot` so the skeleton tests can count cards without matching on
// Tailwind classes that are free to change.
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

// `h-6` is the day heading's real height, set in COLUMN_TITLE: it stood at `h-9
// sm:h-12` from when the sections were `text-4xl/5xl`, which left the
// skeleton's first card row 24px below the one the real sections land on.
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

// The bar's real height is what the grid below it sits on, so leaving it out or
// reserving more would move the whole feed — the phantom pills for the pickers
// VEN-1081 removed were a 36px band the feed dropped through on a phone.
function FilterBar() {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <Bar className="h-9 w-full sm:w-auto sm:min-w-48 sm:flex-1" />
    </div>
  )
}

// Shaped to the viewer's Images setting for the reason FeedColumnBars is: a
// card-grid stand-in that resolves into a text list is the shape swap the
// cookie behind `view` exists to prevent.
export function EventGridSkeleton({
  count = 12,
  view = DEFAULT_FEED_VIEW,
  // The row width the real grid will land on, where that is not the full-width
  // one: a placeholder on a different ladder re-flows every card on the swap.
  gridClassName,
  // TITLELESS_COLUMN_OFFSET, spent on the same branch FeedBody spends it on, so
  // the stand-in and the feed it resolves into start on one line.
  titleless,
}: {
  count?: number
  view?: FeedView
  gridClassName?: string
  titleless?: string
} = {}) {
  return (
    <Placeholder label="skeleton.events">
      {view === 'list' ? (
        <div className={cn('flex flex-col', AGENDA_GAP, titleless)}>
          <AgendaBars days={Math.ceil(count / 2)} />
        </div>
      ) : (
        // A section, not bare cards: the grid this stands in for is grouped by
        // day, and a placeholder with no heading row drops every card 40px the
        // moment it resolves.
        <Section count={count} gridClassName={gridClassName} />
      )}
    </Placeholder>
  )
}

// On the same gutter track as EventAgenda's. Four days of two, which is roughly
// a screenful — a short placeholder collapses the scroll height — and the card
// count that stands in for it is the same events, two to a day.
export function AgendaSkeleton({
  days = 4,
  view = DEFAULT_FEED_VIEW,
}: { days?: number; view?: FeedView } = {}) {
  return (
    <Placeholder
      label="skeleton.savedEvents"
      className={view === 'list' ? `flex flex-col ${AGENDA_GAP}` : undefined}
    >
      {view === 'list' ? (
        <AgendaBars days={days} />
      ) : (
        <Section count={days * 2} />
      )}
    </Placeholder>
  )
}

// The rows alone, for a track that already has a "Loading …" of its own — the
// For You feed's, which stands in for the agenda whenever that is the shape the
// viewer reads it in.
function AgendaBars({ days }: { days: number }) {
  return (
    <>
      {Array.from({ length: days }, (_, d) => (
        <div key={d} className={AGENDA_COLUMNS}>
          <Bar className="h-6 w-20" />
          <div className={`flex flex-col ${AGENDA_GAP}`}>
            <Bar className="h-6 w-full max-w-md" />
            <Bar className="h-6 w-full max-w-sm" />
          </div>
        </div>
      ))}
    </>
  )
}

// Deliberately *not* a Placeholder: a page is allowed one "Loading …", and the
// grid or map below this is the thing worth waiting for.
export function TextLinesSkeleton({ widths }: { widths: string[] }) {
  return (
    <div aria-hidden className="flex flex-col gap-1">
      {widths.map((w) => (
        <Bar key={w} className={cn('h-5', w)} />
      ))}
    </div>
  )
}

// Twelve cards, not one — the first page is a screenful, and a short
// placeholder collapses the scroll height and bounces the footer.
export function FeedSkeleton({
  view = DEFAULT_FEED_VIEW,
}: { view?: FeedView } = {}) {
  return (
    <Placeholder label="skeleton.events" className="flex flex-col gap-8">
      <Bar className="mt-2 h-4 w-64" />
      <FilterBar />
      {view === 'list' ? (
        <div className={`flex flex-col ${AGENDA_GAP}`}>
          <AgendaBars days={6} />
        </div>
      ) : (
        <div className="flex flex-col gap-10">
          <Section count={8} />
          <Section count={4} />
        </div>
      )}
    </Placeholder>
  )
}

// The whole landing page, on the same grid so nothing moves sideways when it
// lands. All three tracks, since this is also the fallback the signed-in feed's
// boundary suspends into, where the activity column arrives with the feed. On
// LANDING_FEED_GRID, not EVENT_GRID: the real feed is two across in its track,
// and a three-across placeholder would re-flow every card on the swap.
export function ForYouSkeleton({
  // It decides the rail's track and nothing else, and both facts hand straight
  // over to the rail's own stand-in — so a wrong guess is a jump between two
  // placeholders.
  follows = true,
  view = DEFAULT_FEED_VIEW,
}: {
  follows?: boolean
  view?: FeedView
} = {}) {
  return (
    <Placeholder label="skeleton.feed" className="flex flex-col gap-8">
      <Bar className="h-4 w-72" />
      <div className={LANDING_COLUMNS}>
        <FeedColumnBars view={view} />
        {/* Each behind its own column's visibility, from the same constant the
            real aside wears: below lg and xl the grid has no track for them.
            Shorter than the columns they stand in for, since the page's scroll
            height is the feed's. */}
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

export function FeedColumnSkeleton({
  view = DEFAULT_FEED_VIEW,
}: {
  view?: FeedView
} = {}) {
  return (
    <Placeholder label="skeleton.feed">
      <FeedColumnBars view={view} />
    </Placeholder>
  )
}

// A panel inside the column whose live region already reported the wait, so
// PanelPlaceholder; one section of two cards, the shape the first page lands
// as.
export function EarlierSectionSkeleton({
  view = DEFAULT_FEED_VIEW,
}: {
  view?: FeedView
} = {}) {
  return (
    <PanelPlaceholder label="when.earlier">
      {view === 'list' ? (
        <div className={`flex flex-col ${AGENDA_GAP}`}>
          <AgendaBars days={2} />
        </div>
      ) : (
        <Section count={2} gridClassName={LANDING_FEED_GRID} />
      )}
    </PanelPlaceholder>
  )
}

// Shaped to whichever way the viewer reads the feed: a card-grid stand-in that
// resolved into a text list would be the shape swap the cookie behind
// `view` exists to prevent (see lib/curation/feed-view.ts).
function FeedColumnBars({ view }: { view: FeedView }) {
  if (view === 'list') {
    return (
      <div className={`flex flex-col ${AGENDA_GAP}`}>
        <AgendaBars days={4} />
      </div>
    )
  }
  return <Section count={6} gridClassName={LANDING_FEED_GRID} />
}

// On ACTIVITY_CARD_SURFACE, the panel the real card wears, so a resolving
// column doesn't snap from one box to another — and `data-slot` so the tests
// can count rows without matching on a class string.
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

// One number, because the two stand-ins for the same column hand over to each
// other, and two counts would resize the column on a skeleton-to-skeleton swap.
const ACTIVITY_SKELETON_ROWS = 3

// `h-6` is COLUMN_TITLE's 24px step and not a token line: the heading is real
// markup in every state the column has, so a bar of the wrong height here is
// the one thing that would move when the items land.
function ActivityColumnBars({ rows }: { rows: number }) {
  return (
    <div className={`flex flex-col ${COLUMN_TITLE_GAP}`}>
      <Bar className="h-6 w-32" />
      <ActivityRowBars rows={rows} />
    </div>
  )
}

// The standalone Activity tab, where the column is the whole page.
export function ActivitySkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <Placeholder label="skeleton.activity">
      <ActivityColumnBars rows={rows} />
    </Placeholder>
  )
}

// The items alone, for ActivityFeed's own waiting state: its heading is real
// markup in every state, so reproducing it here would reflow the column.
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

// Through the real Card and the real RAIL_PANEL rather than a copy of their
// insets: the panel's 24px padding and gaps are the Card's own defaults.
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
                {/* `h-9` is the default button size, and square, like the
                    button. Reserved only where the rows will carry one — signed
                    out they do not. */}
                {follows ? <Bar className="h-9 w-20 shrink-0" /> : null}
              </div>
            ))}
          </div>
        </CardContent>
        {/* The footer's button is default-size, so the box to hold open is 36px
            however tall its text: a 20px bar would let the panel grow when the
            rows land. */}
        <CardFooter className="justify-center">
          <Bar className="my-2 h-5 w-36" />
        </CardFooter>
      </Card>
    </div>
  )
}

// Chips of uneven width, because that is what a cloud of one-word tags wraps
// to. Ten of them is two or three lines in the rail's track, which is a guess.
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
// signed-in viewer's tags are on TAG_CHIP_LG_CLASS (28px) and the index's 20px.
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

// The rail fetches both panels after mount behind DISCOVERY_RAIL_MEDIA.
// Exported separately because the two reads land separately, and a signed-in
// viewer's chip cloud comes off the feed payload with nothing left to wait for.
export function FollowSuggestionsSkeleton({
  // The panel's own cap, so the chip cloud under it does not move down when the
  // rows land. The read sends more and visibleSuggestions slices to it.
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

// `chip` for the same reason TopicCloudBars takes one: the rail's cloud links
// out on the index's 20px chip, and All Events' filters on the 28px one.
export function TopicCloudSkeleton({ chip = 'h-5' }: { chip?: string } = {}) {
  return (
    <PanelPlaceholder label="skeleton.topics">
      <TopicCloudBars chip={chip} />
    </PanelPlaceholder>
  )
}

// The frame is the clamp the real map uses, because the map is most of a
// viewport tall and a placeholder of any other height moves everything on the
// page twice.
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

// On EVENT_DETAIL_COLUMNS — the same grid and outer gap the page lays its two
// columns on, so nothing jumps tracks or re-spaces when the content arrives.
export function EventDetailSkeleton() {
  return (
    <Placeholder
      label="skeleton.event"
      className="flex w-full flex-col gap-10 py-4"
    >
      <Bar className="h-4 w-24" />
      {/* Same rhythm as the real header: gap-4, a 24px when-and-where line and
          the pill control row on pt-3. The bars are h-8 because the `pill`
          button size is; the two have to move together. */}
      <div className="flex flex-col gap-4">
        <Bar className="h-10 w-4/5" />
        <Bar className="h-6 w-1/2" />
        <div className="flex gap-x-8 pt-3">
          <Bar className="h-8 w-32 rounded-full" />
          <Bar className="h-8 w-40 rounded-full" />
        </div>
      </div>
      <div className={EVENT_DETAIL_COLUMNS}>
        {/* The grid's own cells, not `order` over auto-placement: the real body
            names a column and a row per cell. Both sit on the first row, so the
            second is never created. */}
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

// The rail's stand-in is a heading over one text line, because that *is* the
// rail's first real paint — the news read is primed but not awaited.
// Card-shaped bars here would collapse on the swap and grow back.
export function VenueSkeleton({
  view = DEFAULT_FEED_VIEW,
}: { view?: FeedView } = {}) {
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
        {view === 'list' ? (
          <div className={`flex flex-col ${AGENDA_GAP}`}>
            <AgendaBars days={4} />
          </div>
        ) : (
          <Section count={6} gridClassName={VENUE_FEED_GRID} />
        )}
        <NewsColumnBars />
      </div>
    </Placeholder>
  )
}

// `h-6` is COLUMN_TITLE's 24px; the `h-7` it stood at reserved 4px more than
// the real heading fills, enough to sit off the feed's Section beside it.
function NewsColumnBars() {
  return (
    <div className={`flex flex-col ${COLUMN_TITLE_GAP}`}>
      <Bar className="h-6 w-24" />
      <Bar className="h-4 w-32" />
    </div>
  )
}

// A centred single-column page — onboarding and sign-in. `width` because the
// two panels are not the same size.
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

// The router's backstop, for a route that declares no pendingComponent. The
// feed's shape deliberately: a route whose shape differs enough to notice is
// expected to name its own (src/lib/route-streaming.test.ts requires one).
export function PageSkeleton() {
  return (
    <Placeholder label="skeleton.page" className="flex flex-col gap-8">
      <Bar className="mt-2 h-8 w-48" />
      <Cards count={8} />
    </Placeholder>
  )
}
