import { createFileRoute, redirect } from '@tanstack/react-router'

// The search experience lives on the All Events route; /search is a stable
// alias so geo/search links keep working.
export const Route = createFileRoute('/search')({
  validateSearch: (search: Record<string, unknown>) => search,
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/events', search })
  },
})
