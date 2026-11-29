import { Scalar } from '@scalar/hono-api-reference'
import { BRAND_NAME } from '@onandon/events-core/brand'
import { SECURITY_SCHEMES } from './security.ts'
import type { OpenAPIHono } from '@hono/zod-openapi'
import type { ApiEnv } from './types.ts'

const TITLE = `${BRAND_NAME} API`

export const SPEC_PATH = '/openapi.json'
export const DOCS_PATH = '/docs'

// Bump deliberately; see registerDocs.
const SCALAR_BUNDLE =
  'https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.82.1/esm.js'

// The document's version, not the service's: a breaking `/v1` change is a `/v2` path, not a bump here.
const DOCUMENT_VERSION = '1.0.0'

/** Declared for a description and a reading order; openapi.test.ts checks declared and used tags match. */
export const API_TAGS = [
  {
    name: 'events',
    description:
      'The index: a page of the feed, one event, the filter picker, and ' +
      'publishing an event to your own repo.',
  },
  {
    name: 'venues',
    description:
      "A publishing account's page — identity, its events, its posts, and " +
      'claiming the page as the account itself.',
  },
  {
    name: 'curation',
    description:
      'What a viewer has saved and followed, and the For You feed built from ' +
      'it.',
  },
  {
    name: 'activity',
    description:
      "Who has RSVPed or posted about an event — the viewer's graph, or one " +
      'account on its own.',
  },
  {
    name: 'rsvp',
    description:
      'Going and interested, and the whole of an event page that belongs to ' +
      'the viewer.',
  },
  {
    name: 'onboarding',
    description:
      "The welcome screen's starter packs, interests and cities, and the " +
      'picks a new viewer submits.',
  },
  { name: 'map', description: 'Events as map pins, public or followed-only.' },
  {
    name: 'viewer',
    description:
      'Signing in, signing out, and who the current session belongs to.',
  },
  {
    name: 'auth',
    description:
      'The atproto OAuth client document and the redirect a sign-in comes ' +
      'back through. Both are for an authorization server, not for a client.',
  },
  {
    name: 'subscriptions',
    description:
      'Documents a reader polls rather than JSON a client parses: iCalendar ' +
      'and RSS.',
  },
  {
    name: 'service',
    description:
      'Operational, not part of the consumer surface: the health probe and ' +
      'the ingest replay.',
  },
]

const DESCRIPTION = `
A read-mostly HTTP API over an index of [atproto](https://atproto.com) calendar
event records, plus the writes a signed-in viewer makes into their own repo.

**Stability.** Everything under \`/v1\` is versioned by that prefix: fields get
added, never removed or retyped. A breaking change arrives as \`/v2\`. The
infra routes (\`/api/*\`, \`/oauth/*\`) are unversioned because external
consumers already point at those URLs.

**Authentication.** A cookie session, set at the end of the atproto OAuth flow
and nothing a client can mint directly. Each operation says whether it needs
one, works better with one, or ignores it. There are no API keys and no rate
limiting yet, so treat the whole surface as best-effort.

**Caching.** The public reads carry CDN cache headers and may be answered from
an edge or from a shared read-through cache, so a write is not immediately
visible to them. Everything viewer-scoped answers \`Cache-Control: no-store\`
and must not be stored by anything in between.

**Errors.** Every failure is an RFC 9457 \`application/problem+json\` document
carrying the request id from the response's \`X-Request-Id\`. Branch on
\`code\`, not on \`title\`.
`.trim()

/**
 * Off the request, so a preview's "try it" reaches the preview. The scheme comes from x-forwarded-proto
 * only: `requestIsSecure` falls back to `APP_URL`, which would publish `https://localhost` from a dev `.env`.
 */
function serverUrl(request: Request): string {
  const { host, protocol } = new URL(request.url)
  // A proxy chain appends, so the first entry is the client's.
  const [forwarded] = (request.headers.get('x-forwarded-proto') ?? '')
    .split(',')
    .map((value) => value.trim())
  const scheme =
    forwarded === 'https' || forwarded === 'http'
      ? forwarded
      : protocol.replace(':', '')
  return `${scheme}://${host}`
}

function documentConfig(request: Request) {
  return {
    openapi: '3.1.0',
    info: {
      title: TITLE,
      version: DOCUMENT_VERSION,
      description: DESCRIPTION,
    },
    servers: [{ url: serverUrl(request), description: 'This deployment' }],
    tags: API_TAGS,
  }
}

/** Neither route is in the document: they describe the API rather than being part of it. */
export function registerDocs(app: OpenAPIHono<ApiEnv>): void {
  // Through the registry: `OpenAPIObjectConfig` omits `components`.
  for (const [name, scheme] of Object.entries(SECURITY_SCHEMES)) {
    app.openAPIRegistry.registerComponent('securitySchemes', name, scheme)
  }

  app.doc31(SPEC_PATH, (c) => documentConfig(c.req.raw))

  // Pinned: the bundle runs on our origin with the viewer's cookie and inside the CSRF allowlist.
  app.get(
    DOCS_PATH,
    Scalar({
      url: SPEC_PATH,
      pageTitle: TITLE,
      bundle: SCALAR_BUNDLE,
    }),
  )
}
