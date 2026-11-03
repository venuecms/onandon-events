import { Fragment } from 'react'
import { EventCard } from '#/components/event-card'
import { EVENT_GRID } from '#/lib/layout'
import type { ReactNode } from 'react'
import type { WhenSection } from '#/lib/display'
import type { VenueEvent } from '#/lib/events/types'

// The one grouped event grid (home, feed, venue): editorial section heading
// over a responsive card grid. `renderItem` lets a page wrap each card
// (e.g. the feed's reason badges) without forking the section markup.
export function EventSections({
  sections,
  timeZone,
  renderItem,
}: {
  sections: WhenSection[]
  timeZone: string
  renderItem?: (event: VenueEvent) => ReactNode
}) {
  return (
    <div className="flex flex-col gap-10">
      {sections.map((section) => (
        <section key={section.title} className="flex flex-col gap-4">
          {/* 24px, the design's `text-lg` step — the same size "Activity
              Feed" and "Follow Suggestions" are set at, which is what makes
              the day headings read as rail headings rather than as a second
              hero. At text-4xl/5xl these set larger than the 40px hero
              above them and inverted that order. */}
          <h2 className="font-display text-2xl font-bold">
            {section.title}
          </h2>
          <div className={EVENT_GRID}>
            {section.items.map((event) => (
              <Fragment key={event.uri}>
                {renderItem ? (
                  renderItem(event)
                ) : (
                  <EventCard event={event} timeZone={timeZone} />
                )}
              </Fragment>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
