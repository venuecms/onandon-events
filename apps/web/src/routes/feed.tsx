import { createFileRoute, redirect } from '@tanstack/react-router'

// Legacy alias for the For You landing page, kept for old links and returnTo.
export const Route = createFileRoute('/feed')({
  beforeLoad: () => {
    throw redirect({ to: '/' })
  },
})
