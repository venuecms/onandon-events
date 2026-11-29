import { Validator } from '@seriousme/openapi-schema-validator'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  forYouPayloadSchema,
  venueEventSchema,
  venueProfilePayloadSchema,
} from '@onandon/events-contracts'
import { BRAND_NAME } from '@onandon/events-core/brand'
import { createApp } from './app.ts'
import {
  CREATE_EVENT_EXAMPLE,
  EVENT_EXAMPLE,
  FOR_YOU_EXAMPLE,
  VENUE_EXAMPLE,
} from './examples.ts'
import { API_TAGS, DOCS_PATH, SPEC_PATH } from './openapi.ts'
import { appWith, post, signedOut } from './routes/session-fixture.ts'
import {
  DID,
  PDS,
  listRecordsReturning,
} from './routes/subscriptions.fixtures.ts'
import { CRON_SCHEME, SESSION_SCHEME } from './security.ts'
import type { z } from '@hono/zod-openapi'

// The one write a signed-out request reaches, and `startLogin` resolves the handle over the network.
vi.mock('@onandon/events-core/auth/login', () => ({
  startLogin: vi.fn(async () => ({
    ok: true,
    url: 'https://pds.example/auth',
  })),
}))

const ORIGIN = 'https://api.test'

// Every index access can miss; a `Record` would make the `?.` read as redundant.
interface Body {
  content?: Record<string, { example?: unknown } | undefined>
}

interface Operation extends Record<string, unknown> {
  summary?: string
  tags?: Array<string>
  security?: Array<Record<string, Array<string>>>
  responses?: Record<string, Body | undefined>
  requestBody?: Body
}

interface Document extends Record<string, unknown> {
  openapi: string
  info: { title: string; version: string; description?: string }
  servers?: Array<{ url: string }>
  tags?: Array<{ name: string; description?: string }>
  components?: { securitySchemes?: Record<string, unknown> }
  paths: Record<string, Record<string, Operation | undefined> | undefined>
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options']

let doc: Document
let response: Response

beforeAll(async () => {
  response = await createApp().request(`${ORIGIN}${SPEC_PATH}`)
  doc = (await response.json()) as Document
})

function operations(): Array<{
  method: string
  path: string
  operation: Operation
}> {
  return Object.entries(doc.paths)
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([path, item]) =>
      METHODS.flatMap((method) => {
        const operation = item?.[method]
        return operation ? [{ method, path, operation }] : []
      }),
    )
}

function posture(operation: Operation): string {
  const security = operation.security
  if (security === undefined) return 'UNDECLARED'
  if (security.length === 0) return 'public'
  const schemes = security.map((requirement) => Object.keys(requirement))
  if (schemes.some((names) => names.includes(CRON_SCHEME))) return 'cron'
  const optional = schemes.some((names) => names.length === 0)
  if (schemes.some((names) => names.includes(SESSION_SCHEME))) {
    return optional ? 'session?' : 'session'
  }
  return `UNKNOWN(${JSON.stringify(security)})`
}

describe('the served document', () => {
  it('is answered as JSON at /openapi.json', () => {
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/json')
  })

  it('declares the version, the title and a consumer description', () => {
    expect(doc.openapi).toBe('3.1.0')
    expect(doc.info.title).toBe(`${BRAND_NAME} API`)
    expect(doc.info.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(doc.info.description).toBeTruthy()
  })

  it('names the origin it was asked for as the server', () => {
    expect(doc.servers).toEqual([
      { url: ORIGIN, description: 'This deployment' },
    ])
  })

  it('carries the whole route surface, not the routes registered before it', () => {
    expect(operations().length).toBeGreaterThan(30)
  })

  it('validates against the OpenAPI 3.1 schema', async () => {
    const { valid, errors } = await new Validator().validate(doc)

    expect(errors ?? []).toEqual([])
    expect(valid).toBe(true)
  })
})

describe('tags', () => {
  it('declares every tag a route uses', () => {
    const declared = new Set(API_TAGS.map((tag) => tag.name))
    const undeclared = operations().flatMap(({ operation }) =>
      (operation.tags ?? []).filter((tag) => !declared.has(tag)),
    )

    expect([...new Set(undeclared)]).toEqual([])
  })

  it('uses every tag it declares', () => {
    const used = new Set(
      operations().flatMap(({ operation }) => operation.tags ?? []),
    )

    expect(API_TAGS.filter((tag) => !used.has(tag.name))).toEqual([])
  })

  it('gives each one a description', () => {
    expect(API_TAGS.filter((tag) => !tag.description)).toEqual([])
    expect(doc.tags).toEqual(API_TAGS)
  })
})

describe('every operation', () => {
  it('has a summary', () => {
    const without = operations()
      .filter(({ operation }) => !operation.summary)
      .map(({ method, path }) => `${method.toUpperCase()} ${path}`)

    expect(without).toEqual([])
  })

  it('says who may call it', () => {
    const undeclared = operations()
      .filter(({ operation }) => posture(operation).startsWith('UN'))
      .map(({ method, path }) => `${method.toUpperCase()} ${path}`)

    expect(undeclared).toEqual([])
  })

  it('answers each rejection it declares with a problem document', () => {
    const missing = operations().flatMap(({ method, path, operation }) =>
      Object.entries(operation.responses ?? {})
        .filter(([status]) => Number(status) >= 400 && Number(status) < 500)
        .filter(([, body]) => !body?.content?.['application/problem+json'])
        .map(([status]) => `${method.toUpperCase()} ${path} ${status}`),
    )

    expect(missing).toEqual([])
  })

  it('declares the 403 CSRF answers, on every unsafe method', () => {
    const missing = operations()
      .filter(({ method }) => !['get', 'head', 'options'].includes(method))
      .filter(({ operation }) => !('403' in (operation.responses ?? {})))
      .map(({ method, path }) => `${method.toUpperCase()} ${path}`)

    expect(missing).toEqual([])
  })

  it('gives every problem document it declares an example', () => {
    const missing = operations().flatMap(({ method, path, operation }) =>
      Object.entries(operation.responses ?? {})
        .filter(
          ([, body]) => 'application/problem+json' in (body?.content ?? {}),
        )
        .filter(
          ([, body]) =>
            body?.content?.['application/problem+json']?.example === undefined,
        )
        .map(([status]) => `${method.toUpperCase()} ${path} ${status}`),
    )

    expect(missing).toEqual([])
  })
})

describe('security schemes', () => {
  it('declares the session cookie and the cron bearer', () => {
    expect(Object.keys(doc.components?.securitySchemes ?? {}).sort()).toEqual(
      [CRON_SCHEME, SESSION_SCHEME].sort(),
    )
  })

  it('describes the session as the cookie it is', () => {
    expect(doc.components?.securitySchemes?.[SESSION_SCHEME]).toMatchObject({
      type: 'apiKey',
      in: 'cookie',
      name: 'atoll_sid',
    })
  })
})

describe('the examples', () => {
  it.each([
    ['event', venueEventSchema, EVENT_EXAMPLE],
    ['venue', venueProfilePayloadSchema, VENUE_EXAMPLE],
    ['for-you page', forYouPayloadSchema, FOR_YOU_EXAMPLE],
  ])('parses the %s payload against its own schema', (_name, schema, value) => {
    const result = (schema as z.ZodType).safeParse(value)

    expect(result.error?.issues ?? []).toEqual([])
  })

  it('points its description facet at the link text', () => {
    const [facet] = EVENT_EXAMPLE.descriptionFacets ?? []
    const bytes = new TextEncoder().encode(EVENT_EXAMPLE.description)
    const sliced = new TextDecoder().decode(
      bytes.slice(facet.byteStart, facet.byteEnd),
    )

    expect(sliced).toBe('fylkingen.se/tickets')
    expect(facet.uri).toContain(sliced)
  })

  it('keeps the address and the coordinate as separate locations', () => {
    const [address, coordinate] = EVENT_EXAMPLE.locations

    expect(address.street).toBeTruthy()
    expect(address.latitude).toBeUndefined()
    expect(coordinate.latitude).toBeTruthy()
    expect(coordinate.name).toBeUndefined()
  })

  it('reaches the document on the payloads a consumer meets first', () => {
    const exampleAt = (path: string, method: string) =>
      doc.paths[path]?.[method]?.responses?.['200']?.content?.[
        'application/json'
      ]?.example

    expect(exampleAt('/v1/events/{did}/{rkey}', 'get')).toEqual(EVENT_EXAMPLE)
    expect(exampleAt('/v1/venues/{did}', 'get')).toEqual(VENUE_EXAMPLE)
    expect(exampleAt('/v1/feed/for-you', 'get')).toEqual(FOR_YOU_EXAMPLE)
    expect(
      doc.paths['/v1/events']?.post?.requestBody?.content?.['application/json']
        ?.example,
    ).toEqual(CREATE_EVENT_EXAMPLE)
  })
})

// Every refusal provokable with no store, PDS or session. `requestId` is the one field that cannot match.
const REFUSALS = [
  {
    name: 'a facet kind that does not exist',
    path: '/v1/events/facets',
    method: 'get',
    status: '400',
    request: () =>
      createApp().request(`${ORIGIN}/v1/events/facets?facet=venues`),
  },
  {
    name: 'a calendar for a DID that is not one',
    path: '/api/calendar.ics',
    method: 'get',
    status: '400',
    request: () => createApp().request(`${ORIGIN}/api/calendar.ics?did=nope`),
  },
  {
    name: 'an RSS feed for a DID that is not one',
    path: '/api/feed.xml',
    method: 'get',
    status: '400',
    request: () => createApp().request(`${ORIGIN}/api/feed.xml?did=nope`),
  },
  {
    name: 'a calendar for a DID with no PDS',
    path: '/api/calendar.ics',
    method: 'get',
    status: '404',
    request: () =>
      createApp({
        calendar: {
          resolvePdsFn: async () => null,
          listRecordsFn: listRecordsReturning([]),
          ensureFreshFn: async () => {},
          loadEventsFn: async () => [],
        },
      }).request(`${ORIGIN}/api/calendar.ics?did=${DID}`),
  },
  {
    name: 'an RSS feed for a DID with no PDS',
    path: '/api/feed.xml',
    method: 'get',
    status: '404',
    request: () =>
      createApp({
        feed: {
          resolvePdsFn: async () => null,
          listRecordsFn: listRecordsReturning([]),
          ensureFreshFn: async () => {},
          loadEventsFn: async () => [],
        },
      }).request(`${ORIGIN}/api/feed.xml?did=${DID}`),
  },
  {
    name: 'a calendar whose PDS read came back partial',
    path: '/api/calendar.ics',
    method: 'get',
    status: '502',
    request: async () => {
      // The 5xx logs itself; noise here.
      const silent = vi.spyOn(console, 'error').mockImplementation(() => {})
      const answer = await createApp({
        calendar: {
          resolvePdsFn: async () => PDS,
          listRecordsFn: listRecordsReturning([], true),
          ensureFreshFn: async () => {},
          loadEventsFn: async () => [],
        },
      }).request(`${ORIGIN}/api/calendar.ics?did=${DID}`)
      silent.mockRestore()
      return answer
    },
  },
  {
    name: 'a replay with no bearer token',
    path: '/api/cron/replay',
    method: 'get',
    status: '401',
    request: async () => {
      vi.stubEnv('CRON_SECRET', 'shhh')
      const answer = await createApp().request(`${ORIGIN}/api/cron/replay`)
      vi.unstubAllEnvs()
      return answer
    },
  },
  {
    name: 'a replay whose stage failed',
    path: '/api/cron/replay',
    method: 'get',
    status: '500',
    request: async () => {
      // Unset, not merely unstubbed: an ambient `CRON_SECRET` would 401 before the handler.
      vi.stubEnv('CRON_SECRET', '')
      const silent = vi.spyOn(console, 'error').mockImplementation(() => {})
      const answer = await createApp({
        replay: async () => ({
          ok: false,
          ranMs: 12,
          cursorMs: 1_767_000_000_000,
          eventCount: 0,
          collections: [],
        }),
      }).request(`${ORIGIN}/api/cron/replay`)
      silent.mockRestore()
      vi.unstubAllEnvs()
      return answer
    },
  },
] as const

describe('a published problem example', () => {
  it.each(REFUSALS)(
    'is what $path answers for $name',
    async ({ path, method, status, request }) => {
      const refused = await request()
      const actual = (await refused.json()) as Record<string, unknown>
      const published = doc.paths[path]?.[method]?.responses?.[status]
        ?.content?.['application/problem+json']?.example as
        Record<string, unknown> | undefined

      expect(refused.status).toBe(Number(status))
      expect({ ...published, requestId: undefined }).toEqual({
        ...actual,
        requestId: undefined,
      })
    },
  )
})

// Sent for real, signed out: the validator runs before the handler, so a 400 means the example was refused.
describe('every published request body example', () => {
  it('is a body its own route accepts', async () => {
    const refused: Array<string> = []

    for (const { method, path, operation } of operations()) {
      const example = operation.requestBody?.content?.['application/json']
        ?.example as Record<string, unknown> | undefined
      if (example === undefined) continue
      const url = path.replace('{did}', String(example.did ?? ''))
      const answer = await appWith(signedOut()).request(post(url, example))
      if (answer.status === 400) {
        refused.push(`${method.toUpperCase()} ${path}: ${await answer.text()}`)
      }
    }

    expect(refused).toEqual([])
  })

  it('covers every write', () => {
    const without = operations()
      .filter(({ operation }) => operation.requestBody !== undefined)
      .filter(
        ({ operation }) =>
          operation.requestBody?.content?.['application/json']?.example ===
          undefined,
      )
      .map(({ method, path }) => `${method.toUpperCase()} ${path}`)

    expect(without).toEqual([])
  })
})

describe('the route inventory', () => {
  it('matches the recorded one', async () => {
    const inventory = operations()
      .map(({ method, path, operation }) =>
        [
          // The width of DELETE.
          method.toUpperCase().padEnd(6),
          path.padEnd(42),
          (operation.tags ?? []).join(',').padEnd(18),
          posture(operation).padEnd(9),
          Object.keys(operation.responses ?? {})
            .sort()
            .join(' '),
        ].join(' '),
      )
      .join('\n')

    await expect(`${inventory}\n`).toMatchFileSnapshot(
      './__snapshots__/openapi-inventory.txt',
    )
  })
})

describe('the reference UI', () => {
  it('renders a page pointed at the document', async () => {
    const page = await createApp().request(`${ORIGIN}${DOCS_PATH}`)

    expect(page.status).toBe(200)
    expect(page.headers.get('content-type')).toContain('text/html')
    const html = await page.text()
    expect(html).toContain(SPEC_PATH)
    expect(html).toContain(`${BRAND_NAME} API`)
  })
})
