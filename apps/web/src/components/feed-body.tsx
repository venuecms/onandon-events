import { useMemo } from 'react'
import { EventAgenda } from '#/components/event-agenda'
import { EventCard } from '#/components/event-card'
import { EventSections } from '#/components/event-sections'
import {
  agendaFromSections,
  claimedNameFor,
  isPastSection,
} from '#/lib/display'
import { useLocale, useTranslate } from '#/lib/i18n/context'
import { COLUMN_TITLE, COLUMN_TITLE_GAP } from '#/lib/layout'
import { cn } from '#/lib/utils'
import type { ReactNode } from 'react'
import type { AgendaDay, WhenSection } from '#/lib/display'
import type { Locale } from '#/lib/i18n/locales'
import type { PlainMessageKey } from '#/lib/i18n/messages'
import type { CardEvent } from '#/lib/events/types'
import type { FeedView } from '#/lib/curation/feed-view'

/**
 * Any list of events in whichever shape the viewer picked (VEN-1117): the
 * grouped card grid, or the agenda over the same sections.
 *
 * One component for both, so the upcoming half and the paginated Earlier half
 * cannot end up in different shapes — and so every surface that offers both,
 * Saved included, offers the same two.
 *
 * `renderItem` is the grid's alone. The agenda rows have no slot for the feed's
 * reason badges, which is the trade the list is for: six rows of type instead of
 * six cards. Without one the grid draws the plain card, which is the only way
 * `claimedNames` reaches both shapes.
 */
export function FeedBody({
  view,
  sections,
  timeZone,
  // The clock the sections were bucketed against, so the agenda's year
  // suffixes cannot disagree with the grouping above them.
  now,
  gridClassName,
  claimedNames,
  aside,
  renderItem,
  titleless,
  viewerDid,
}: {
  view: FeedView
  sections: WhenSection[]
  timeZone: string
  now: Date
  gridClassName: string
  // Optional for the reason it is on EventAgenda: most surfaces do not know
  // which venues claimed a page, and a tick nobody can vouch for is worse than
  // none.
  claimedNames?: ReadonlyMap<string, string | null>
  aside?: ReactNode
  renderItem?: (event: CardEvent) => ReactNode
  // TITLELESS_COLUMN_OFFSET, from a track standing beside a titled column. Only
  // the agenda spends it: the grid's day headings are a title row of their own,
  // and wearing both would drop it a second one below the column beside it.
  titleless?: string
  // Who is looking, for the grid's cards — the agenda has no card to put a
  // menu on. Optional for the reason claimedNames is: a surface that does not
  // know the viewer offers nothing on their behalf.
  viewerDid?: string | null
}) {
  const t = useTranslate()
  const locale = useLocale()
  // Gated on the view inside the memo rather than skipped around it: the grid
  // never needs the grouping, and the Earlier half accumulates every walked
  // page into `sections`.
  const groups = useMemo(
    () =>
      view === 'list'
        ? agendaGroups(locale, sections, timeZone, now)
        : EMPTY_GROUPS,
    [view, locale, sections, timeZone, now],
  )
  if (view === 'grid') {
    // EventSections' own default card knows nothing of the claim map, so a
    // caller that hands one over gets a card that does. A `renderItem` of the
    // caller's own wins: it is drawing its own card and makes its own claims.
    const card =
      renderItem ??
      (claimedNames === undefined
        ? undefined
        : (event: CardEvent) => (
            <EventCard
              event={event}
              timeZone={timeZone}
              claimedName={claimedNameFor(claimedNames, event.did)}
              viewerDid={viewerDid}
            />
          ))
    return (
      <EventSections
        sections={sections}
        timeZone={timeZone}
        gridClassName={gridClassName}
        headingAside={aside}
        renderItem={card}
        viewerDid={viewerDid}
      />
    )
  }
  // The same condition the first group's heading row is drawn on below: an
  // all-past agenda is headed "Earlier", and taking the offset as well would
  // drop it the second title row this prop exists to prevent.
  const headed = groups.length > 0 && Boolean(groups[0].titleKey || aside)
  return (
    <div className={cn('flex flex-col gap-10', !headed && titleless)}>
      {groups.map((group, index) => (
        <div key={group.key} className={`flex flex-col ${COLUMN_TITLE_GAP}`}>
          {/* The same heading row EventSections draws, so the aside sits where
              the grid puts it — flush right, on the heading's baseline.
              `ms-auto` rather than `justify-between`: the upcoming group has no
              heading to be spaced against. */}
          {group.titleKey || (aside && index === 0) ? (
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              {group.titleKey ? (
                <h2 className={COLUMN_TITLE}>{t(group.titleKey)}</h2>
              ) : null}
              {aside && index === 0 ? (
                <div className="ms-auto">{aside}</div>
              ) : null}
            </div>
          ) : null}
          <EventAgenda
            days={group.days}
            timeZone={timeZone}
            claimedNames={claimedNames}
          />
        </div>
      ))}
      {/* Nothing to hang it on, and the export has to stay on the page. */}
      {groups.length === 0 && aside ? (
        <div className="flex justify-end">{aside}</div>
      ) : null}
    </div>
  )
}

type AgendaGroup = {
  key: string
  titleKey?: PlainMessageKey
  days: AgendaDay[]
}

const EMPTY_GROUPS: AgendaGroup[] = []

/**
 * Two groups at most, and only the past one is headed.
 *
 * The agenda prints no section titles — that is what makes it the Saved page's
 * list rather than the grid with dates — but the day gutters run forwards
 * through the upcoming half and backwards through the past one, so with nothing
 * between them a show from last month reads as one coming up.
 */
function agendaGroups(
  locale: Locale,
  sections: WhenSection[],
  timeZone: string,
  now: Date,
): AgendaGroup[] {
  const groups: AgendaGroup[] = []
  const upcoming = sections.filter((section) => !isPastSection(section))
  const past = sections.filter(isPastSection)
  if (upcoming.length > 0) {
    groups.push({
      key: 'upcoming',
      days: agendaFromSections(locale, upcoming, timeZone, now),
    })
  }
  if (past.length > 0) {
    groups.push({
      key: 'earlier',
      titleKey: 'when.earlier',
      days: agendaFromSections(locale, past, timeZone, now),
    })
  }
  return groups
}
