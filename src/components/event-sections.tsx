import { Fragment } from 'react'
import { EventCard } from '#/components/event-card'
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
          <h2 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">
            {section.title}
          </h2>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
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
