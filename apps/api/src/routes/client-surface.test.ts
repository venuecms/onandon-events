import { describe, expect, it, vi } from 'vitest'
import { CLIENT_CALLS, createApiClient } from '@onandon/events-api-client'
import { createApp } from '../app.ts'

// The seam between the two halves of VEN-1116: every call @onandon/events-api-client
// can make has to address a route this service registers, with the method it
// registered it under. Without this, a renamed path is a 404 nothing fails on
// until a page is opened — the client's types say nothing about where it
// points, and the OpenAPI document says nothing about who calls it.
//
// No handler runs: the client is driven against a fetch that records and
// answers 204, and the recorded URLs are matched against the document the
// routes define themselves. That keeps this a statement about routing rather
// than about a database.

interface Recorded {
  method: string
  path: string
}

function recordedCalls(): Promise<Array<Recorded>> {
  const calls: Array<Recorded> = []
  // By method and path both: the event page's read and the delete share a
  // path, and answering that read a 204 is a failure rather than a success.
  const noContent = new Set(
    CLIENT_CALLS.filter((call) => call.noContent).map(
      (call) => `${call.method} ${call.path}`,
    ),
  )
  const client = createApiClient({
    baseUrl: 'https://api.test',
    fetch: vi.fn(async (input, init) => {
      calls.push({
        method: (init as RequestInit | undefined)?.method ?? 'GET',
        path: new URL(String(input)).pathname,
      })
      // What the transport will accept for this call, and no more: JSON for a
      // read, a bare 204 for a call the table marks `noContent` — each is
      // what the other would be refused for.
      const seen = `${(init as RequestInit | undefined)?.method ?? 'GET'} ${
        new URL(String(input)).pathname
      }`
      return noContent.has(seen)
        ? new Response(null, { status: 204 })
        : new Response('{}', {
            headers: { 'content-type': 'application/json' },
          })
    }),
  })
  return Promise.all(CLIENT_CALLS.map((call) => call.invoke(client))).then(
    () => calls,
  )
}

/** `/v1/venues/{did}/events` as a matcher for a path with a DID in it. */
function templateMatcher(template: string): RegExp {
  const pattern = template
    .split('/')
    .map((part) =>
      part.startsWith('{') && part.endsWith('}')
        ? '[^/]+'
        : part.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`),
    )
    .join('/')
  return new RegExp(`^${pattern}$`)
}

type Document = ReturnType<ReturnType<typeof createApp>['getOpenAPI31Document']>

function routes(): Array<{
  matcher: RegExp
  methods: Set<string>
  /** The success statuses each method declares, by method. */
  statuses: Map<string, Set<string>>
}> {
  const paths: Document['paths'] = createApp().getOpenAPI31Document({
    openapi: '3.1.0',
    info: { title: 't', version: '0' },
  }).paths
  return Object.entries(paths ?? {}).map(([template, operations]) => ({
    matcher: templateMatcher(template),
    methods: new Set(Object.keys(operations).map((m) => m.toUpperCase())),
    statuses: new Map(
      Object.entries(operations).map(([method, operation]) => [
        method.toUpperCase(),
        new Set(Object.keys(operation.responses ?? {})),
      ]),
    ),
  }))
}

describe('@onandon/events-api-client against this service', () => {
  // The other half of the status the transport insists on: the client refuses
  // anything but a 204 for these three, so the routes have to declare it. A
  // route that started answering 200 with a body would fail every one of them
  // in the browser and nothing here would have noticed.
  it('answers 204 on exactly the calls the client sends nothing back for', () => {
    const declared = new Set<string>()
    for (const { matcher, methods, statuses } of routes()) {
      for (const method of methods) {
        if (statuses.get(method)?.has('204'))
          declared.add(`${method} ${matcher.source}`)
      }
    }

    const mismatched = CLIENT_CALLS.filter((call) => {
      const route = routes().find(
        (candidate) =>
          candidate.matcher.test(call.path) &&
          candidate.methods.has(call.method),
      )
      const answers204 = route?.statuses.get(call.method)?.has('204') === true
      return answers204 !== (call.noContent === true)
    }).map((call) => call.name)

    expect(declared.size).toBeGreaterThan(0)
    expect(mismatched).toEqual([])
  })

  it('addresses a registered route with every call it makes', async () => {
    const registered = routes()

    const unrouted = (await recordedCalls()).filter(
      ({ method, path }) =>
        !registered.some(
          (route) => route.matcher.test(path) && route.methods.has(method),
        ),
    )

    expect(unrouted).toEqual([])
  })

  // The table is what the assertion above walks, so an empty one would pass it
  // without having checked anything.
  it('has calls to check', async () => {
    expect((await recordedCalls()).length).toBe(CLIENT_CALLS.length)
    expect(CLIENT_CALLS.length).toBeGreaterThan(30)
  })

  // Not a restatement of the above: it proves the matcher can fail, so a
  // mistake in `templateMatcher` cannot make the whole suite vacuous.
  it('does not match a path this service never registered', () => {
    const registered = routes()

    expect(registered.some((route) => route.matcher.test('/v1/nonsense'))).toBe(
      false,
    )
  })
})
