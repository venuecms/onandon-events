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

// The version of the *document*, not of the service: it says what shape the
// described surface is in, and the surface is `/v1`. A breaking change to a
// `/v1` route is a `/v2` path rather than a bump here.
const DOCUMENT_VERSION = '1.0.0'

/**
 * One tag per domain, declared here rather than left to the generator.
 *
 * An undeclared tag still groups a route, but with no description and in
 * whatever order the paths happened to register — and the order is what a
 * reader meets the API in. `openapi.test.ts` holds the two halves together: no
 * tag declared that no route uses, and no route using one not declared.
 */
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
one, works better with one, or ignores it. There are no API keys: a consumer
authenticates as a viewer or not at all.

**Rate limiting.** Per-minute budgets, counted per client address — or, for a
caller no proxy reports an address for, per session. Reads, writes and proxied
media each have their own, so a page's worth of images cannot spend your
ability to read, and the health probe has a fourth. An answer inside its
budget carries
\`RateLimit-Limit\`, \`RateLimit-Remaining\` and \`RateLimit-Reset\`; over it,
the answer is a 429 problem document with \`code: "rate_limited"\` and a
\`Retry-After\` in seconds. The ingest replay is exempt for the scheduler that
holds its bearer token, and nobody else.
Deliberately a ceiling on abuse rather than a guarantee: where the counter
behind it cannot answer, requests pass uncounted. Those carry no
\`RateLimit-*\` headers at all, and neither do the public reads that are
cacheable at the edge — one caller's remaining budget must not be stored and
served to the next — so treat the absence of these headers as "not reported"
rather than as "no limit".

**Caching.** The public reads carry CDN cache headers and may be answered from
an edge or from a shared read-through cache, so a write is not immediately
visible to them. Everything viewer-scoped answers \`Cache-Control: no-store\`
and must not be stored by anything in between.

**Errors.** Every failure is an RFC 9457 \`application/problem+json\` document
carrying the request id from the response's \`X-Request-Id\`. Branch on
\`code\`, not on \`title\`.
`.trim()

/**
 * Where this document says the API is.
 *
 * Off the request rather than from configuration: the service is reachable at
 * several origins over its life — a localhost, a preview, the deployment — and
 * a document that names the wrong one sends every "try it" button somewhere
 * that does not answer.
 *
 * The scheme cannot come from the URL alone. Under the node entry behind a TLS
 * terminator the request this process sees is plain http, and a server named
 * `http://` would have a browser's reference UI make a mixed-content call it
 * then blocks. The proxy's own header is the answer, and only it:
 * `requestIsSecure` would do for a cookie scope, but it falls back to `APP_URL`
 * being https, which would publish `https://localhost:3001` to a developer
 * whose `.env` names the deployment.
 */
function serverUrl(request: Request): string {
  const { host, protocol } = new URL(request.url)
  // A proxy chain appends rather than replaces, so the first entry is the
  // one the client actually spoke.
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

/**
 * Serve the document and the reference UI.
 *
 * Side-effecting and called before the routes are registered, like the other
 * `register*` functions: `doc31` generates on request, off the registry every
 * later `.openapi()` call also writes to, so the document is complete whatever
 * order this runs in.
 *
 * Neither route is itself in the document. They describe the API rather than
 * being part of it, and a generated client has no use for either.
 */
export function registerDocs(app: OpenAPIHono<ApiEnv>): void {
  // Through the registry and not the document config: `OpenAPIObjectConfig`
  // omits `components`, because the generator builds that section itself out
  // of the schemas the routes referenced.
  for (const [name, scheme] of Object.entries(SECURITY_SCHEMES)) {
    app.openAPIRegistry.registerComponent('securitySchemes', name, scheme)
  }

  app.doc31(SPEC_PATH, (c) => documentConfig(c.req.raw))

  // Pinned rather than tracking the tag. This page is served from our origin,
  // so the bundle runs with the viewer's session cookie and from inside the
  // CSRF allowlist — an unpinned `@latest` would make every publish of someone
  // else's package a change to what this deployment executes.
  app.get(
    DOCS_PATH,
    Scalar({
      url: SPEC_PATH,
      pageTitle: TITLE,
      bundle: SCALAR_BUNDLE,
    }),
  )
}
