import { Fragment } from 'react'
import { EventCard } from '#/components/event-card'
import { useTranslate } from '#/lib/i18n/context'
import { COLUMN_TITLE, COLUMN_TITLE_GAP, EVENT_GRID } from '#/lib/layout'
import type { ReactNode } from 'react'
import type { WhenSection } from '#/lib/display'
import type { CardEvent } from '#/lib/events/types'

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
  viewerDid?: string | null
  gridClassName?: string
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
