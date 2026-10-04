import { createFileRoute } from '@tanstack/react-router'
import { buildClientMetadata } from '#/lib/auth/client-metadata'
import { appUrl } from '#/lib/auth/oauth'

export const Route = createFileRoute('/oauth/client-metadata.json')({
  server: {
    handlers: {
      // Authorization servers fetch this during every login; it's pure
      // config, so serve it without touching the session store.
      GET: () => Response.json(buildClientMetadata(appUrl())),
    },
  },
})
