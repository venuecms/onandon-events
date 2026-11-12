import { createFileRoute, redirect } from '@tanstack/react-router'

// For You is the landing page now (VEN-975); /feed is a stable alias so the
// links, bookmarks and sign-in returnTo values that predate the move keep
// working instead of 404ing.
export const Route = createFileRoute('/feed')({
  beforeLoad: () => {
    throw redirect({ to: '/' })
  },
})
