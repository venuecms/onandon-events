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

// Not `bg-muted`: the card a bar sits in is `bg-muted` too.
function Bar({ className }: { className?: string }) {
  return (
    <div
      className={cn('rounded-none bg-foreground/10 animate-pulse', className)}
    />
  )
}

// One `role="status"` per skeleton; the bars are decoration.
function Placeholder({
  label,
  className,
  children,
}: {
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

// No `role="status"`: these sit in a column or rail whose wait is already
// reported, or deliberately silent.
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

function CardBody() {
  return (
    <div
      data-slot="event-card-skeleton"
      className={cn(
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

function FilterBar() {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <Bar className="h-9 w-full sm:w-auto sm:min-w-48 sm:flex-1" />
    </div>
  )
}

export function EventGridSkeleton({
  count = 12,
  view = DEFAULT_FEED_VIEW,
  gridClassName,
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
        <Section count={count} gridClassName={gridClassName} />
      )}
    </Placeholder>
  )
}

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

// Not a Placeholder: a page gets one "Loading …", and the grid or map below is
// it.
export function TextLinesSkeleton({ widths }: { widths: string[] }) {
  return (
    <div aria-hidden className="flex flex-col gap-1">
      {widths.map((w) => (
        <Bar key={w} className={cn('h-5', w)} />
      ))}
    </div>
  )
}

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

export function ForYouSkeleton({
  // A wrong guess here is a jump when the rail's own stand-in takes over.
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

// Shared by both stand-ins for the column, which hand over to each other.
const ACTIVITY_SKELETON_ROWS = 3

function ActivityColumnBars({ rows }: { rows: number }) {
  return (
    <div className={`flex flex-col ${COLUMN_TITLE_GAP}`}>
      <Bar className="h-6 w-32" />
      <ActivityRowBars rows={rows} />
    </div>
  )
}

export function ActivitySkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <Placeholder label="skeleton.activity">
      <ActivityColumnBars rows={rows} />
    </Placeholder>
  )
}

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
                {follows ? <Bar className="h-9 w-20 shrink-0" /> : null}
              </div>
            ))}
          </div>
        </CardContent>
        <CardFooter className="justify-center">
          <Bar className="my-2 h-5 w-36" />
        </CardFooter>
      </Card>
    </div>
  )
}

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

export function FollowSuggestionsSkeleton({
  rows = MAX_SUGGESTIONS,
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

export function TopicCloudSkeleton({ chip = 'h-5' }: { chip?: string } = {}) {
  return (
    <PanelPlaceholder label="skeleton.topics">
      <TopicCloudBars chip={chip} />
    </PanelPlaceholder>
  )
}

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

export function EventDetailSkeleton() {
  return (
    <Placeholder
      label="skeleton.event"
      className="flex w-full flex-col gap-10 py-4"
    >
      <Bar className="h-4 w-24" />
      <div className="flex flex-col gap-4">
        <Bar className="h-10 w-4/5" />
        <Bar className="h-6 w-1/2" />
        <div className="flex gap-x-8 pt-3">
          <Bar className="h-8 w-32 rounded-full" />
          <Bar className="h-8 w-40 rounded-full" />
        </div>
      </div>
      <div className={EVENT_DETAIL_COLUMNS}>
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

function NewsColumnBars() {
  return (
    <div className={`flex flex-col ${COLUMN_TITLE_GAP}`}>
      <Bar className="h-6 w-24" />
      <Bar className="h-4 w-32" />
    </div>
  )
}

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

// route-streaming.test.ts requires a route of a noticeably different shape to
// name its own.
export function PageSkeleton() {
  return (
    <Placeholder label="skeleton.page" className="flex flex-col gap-8">
      <Bar className="mt-2 h-8 w-48" />
      <Cards count={8} />
    </Placeholder>
  )
}
