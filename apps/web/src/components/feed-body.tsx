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

export function FeedBody({
  view,
  sections,
  timeZone,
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
  claimedNames?: ReadonlyMap<string, string | null>
  aside?: ReactNode
  renderItem?: (event: CardEvent) => ReactNode
  // Only the agenda spends it: the grid's day headings are already a title row.
  titleless?: string
  viewerDid?: string | null
}) {
  const t = useTranslate()
  const locale = useLocale()
  const groups = useMemo(
    () =>
      view === 'list'
        ? agendaGroups(locale, sections, timeZone, now)
        : EMPTY_GROUPS,
    [view, locale, sections, timeZone, now],
  )
  if (view === 'grid') {
    // EventSections' default card knows nothing of the claim map; a caller's
    // `renderItem` wins.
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
  // Same condition as the first heading row below: a headed group must not also
  // take the offset.
  const headed = groups.length > 0 && Boolean(groups[0].titleKey || aside)
  return (
    <div className={cn('flex flex-col gap-10', !headed && titleless)}>
      {groups.map((group, index) => (
        <div key={group.key} className={`flex flex-col ${COLUMN_TITLE_GAP}`}>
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

// Only the past group is headed: the gutters run backwards through it, so
// unheaded it reads as upcoming.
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
