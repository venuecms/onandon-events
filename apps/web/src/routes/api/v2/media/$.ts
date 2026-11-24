import { createFileRoute } from '@tanstack/react-router'
import { handleMediaProxy } from '@onandon-events/core/media/proxy'

// Same-origin mirror of app.venuecms.com/api/v2/media/<path>. The path is
// deliberately identical to the upstream's, so a record's media URL only ever
// loses its origin on the way here (@onandon-events/core/media/url). All of the
// behaviour, and all of the tests, live in @onandon-events/core/media/proxy — apps/api
// serves this same path from it.
//
// Known dev-server quirk, not a bug in this route: under `pnpm dev` a request
// carrying `sec-fetch-dest: image` — i.e. every <img> the browser loads —
// 404s before reaching any handler. Nitro's vite dev middleware treats any
// non-document fetch destination as a static asset and hands it to vite,
// and because TanStack Start registers through nitro's `/**` catch-all the
// earlier "a real route matched" branch never fires. It affects the existing
// /api/calendar.ics the same way. `vite preview` and Vercel have no such
// middleware, so covers load there; check image changes against a build.
export const Route = createFileRoute('/api/v2/media/$')({
  server: {
    handlers: {
      GET: ({ request }) => handleMediaProxy(request),
      HEAD: ({ request }) => handleMediaProxy(request),
    },
  },
})
