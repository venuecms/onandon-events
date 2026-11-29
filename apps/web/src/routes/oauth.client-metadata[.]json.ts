import { createFileRoute } from '@tanstack/react-router'
import { buildClientMetadata } from '@onandon/events-core/auth/client-metadata'
import { oauthClientOrigin } from '@onandon/events-core/config'

export const Route = createFileRoute('/oauth/client-metadata.json')({
  server: {
    handlers: {
      GET: () => Response.json(buildClientMetadata(oauthClientOrigin())),
    },
  },
})
