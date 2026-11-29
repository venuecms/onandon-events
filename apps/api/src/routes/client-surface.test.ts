import { describe, expect, it, vi } from 'vitest'
import { CLIENT_CALLS, createApiClient } from '@onandon/events-api-client'
import { createApp } from '../app.ts'

// Every api-client call must address a route this service registers, under the same method. No handler runs.

interface Recorded {
  method: string
  path: string
}

function recordedCalls(): Promise<Array<Recorded>> {
  const calls: Array<Recorded> = []
  // By method and path: the event read and the delete share a path.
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

  it('has calls to check', async () => {
    expect((await recordedCalls()).length).toBe(CLIENT_CALLS.length)
    expect(CLIENT_CALLS.length).toBeGreaterThan(30)
  })

  it('does not match a path this service never registered', () => {
    const registered = routes()

    expect(registered.some((route) => route.matcher.test('/v1/nonsense'))).toBe(
      false,
    )
  })
})
