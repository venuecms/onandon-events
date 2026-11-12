import { createFileRoute, redirect } from '@tanstack/react-router'
import { withoutLocationParams } from '#/lib/events/location-params'

// The search experience lives on the All Events route; /search is a stable
// alias so search links keep working.
export const Route = createFileRoute('/search')({
  validateSearch: (search: Record<string, unknown>) => search,
  beforeLoad: ({ search }) => {
    // Minus the location, which a URL does not carry any more (VEN-1085).
    // Dropped here rather than left to /events' own scrub, which would make a
    // legacy link two redirects instead of one.
    throw redirect({ to: '/events', search: withoutLocationParams(search) })
  },
})
