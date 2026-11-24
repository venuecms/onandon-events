import { createFileRoute } from '@tanstack/react-router'
import { completeOAuthCallback } from '@onandon-events/core/auth/callback'

export const Route = createFileRoute('/oauth/callback')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { location, setCookie } = await completeOAuthCallback(request)
        const headers = new Headers({ Location: location })
        if (setCookie !== undefined) headers.set('Set-Cookie', setCookie)
        return new Response(null, { status: 302, headers })
      },
    },
  },
})
