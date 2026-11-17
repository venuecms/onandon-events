import { Fragment } from 'react'
import { EventCard } from '#/components/event-card'
import { useTranslate } from '#/lib/i18n/context'
import { COLUMN_TITLE, COLUMN_TITLE_GAP, EVENT_GRID } from '#/lib/layout'
import type { ReactNode } from 'react'
import type { WhenSection } from '#/lib/display'
import type { CardEvent } from '#/lib/events/types'

// The one grouped event grid (home, feed, venue): editorial section heading
// over a responsive card grid. `renderItem` lets a page wrap each card
// (e.g. the feed's reason badges) without forking the section markup.
export function EventSections({
  sections,
  timeZone,
  renderItem,
  gridClassName = EVENT_GRID,
  headingAside,
  viewerDid,
}: {
  sections: WhenSection[]
  timeZone: string
  renderItem?: (event: CardEvent) => ReactNode
  // Passed to the default card, which is what lets it offer its author the
  // delete menu. A caller drawing its own card carries this itself.
  viewerDid?: string | null
  // The row width, for the one page whose grid does not sit at full width:
  // the landing feed is a track of a three-column page, so EVENT_GRID's
  // three-across would put a card at 227px there (see LANDING_FEED_GRID).
  // Defaulted rather than required, so every other caller keeps the one
  // grid.
  gridClassName?: string
  // Rendered on the first section's heading line, flush right. The
  // Riso-Style frames put "Add to your iCal or Google Calendar" there
  // (VEN-1032) — beside "Today" rather than above the whole feed, which is
  // where it sat before and where it read as a caption on the scope note.
  //
  // The *first* section and not every one: it is a property of the list,
  // not of the day.
  headingAside?: ReactNode
}) {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-10">
      {sections.map((section, index) => (
        <section
          key={section.titleKey}
          className={`flex flex-col ${COLUMN_TITLE_GAP}`}
        >
          {/* 24px, the design's `text-lg` step — the same size "Activity
              Feed" and "Follow Suggestions" are set at, which is what makes
              the day headings read as rail headings rather than as a second
              hero. At text-4xl/5xl these set larger than the 40px hero
              above them and inverted that order.

              `items-baseline` on the row, so the aside sits on the
              heading's baseline rather than being centred against it. */}
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className={COLUMN_TITLE}>{t(section.titleKey)}</h2>
            {index === 0 && headingAside ? headingAside : null}
          </div>
          <div className={gridClassName}>
            {section.items.map((event) => (
              <Fragment key={event.uri}>
                {renderItem ? (
                  renderItem(event)
                ) : (
                  <EventCard
                    event={event}
                    timeZone={timeZone}
                    viewerDid={viewerDid}
                  />
                )}
              </Fragment>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
