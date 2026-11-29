import { createFileRoute, redirect } from '@tanstack/react-router'
import { withoutLocationParams } from '#/lib/events/location-params'

export const Route = createFileRoute('/search')({
  validateSearch: (search: Record<string, unknown>) => search,
  beforeLoad: ({ search }) => {
    // Location params are dropped here so a legacy link is one redirect, not two.
    throw redirect({ to: '/events', search: withoutLocationParams(search) })
  },
})
