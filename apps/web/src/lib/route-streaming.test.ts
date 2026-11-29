import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROUTES = resolve(__dirname, '..', 'routes')

function routeModules(): string[] {
  return readdirSync(ROUTES, { recursive: true, encoding: 'utf8' }).filter(
    (f) => /\.tsx$/.test(f),
  )
}

// The root is the frame every pending page paints inside; it never re-runs.
const ROOT = '__root.tsx'

function source(name: string): string {
  return readFileSync(join(ROUTES, name), 'utf8')
}

// Bounded to the loader option, so the page's own `await`s aren't counted.
function loaderBody(src: string): string {
  const start = src.indexOf('  loader:')
  const end = src.indexOf('  component:', start)
  expect(start, 'no loader in this route').toBeGreaterThan(-1)
  expect(end, 'no component after the loader').toBeGreaterThan(start)
  return src.slice(start, end)
}

function isPageRoute(src: string): boolean {
  return /^\s*component:/m.test(src)
}

describe('routes acknowledge a navigation before their data arrives', () => {
  it('every page route declares a pendingComponent', () => {
    const offenders = routeModules().filter(
      (name) =>
        name !== ROOT &&
        isPageRoute(source(name)) &&
        !/^\s*pendingComponent:/m.test(source(name)),
    )
    expect(offenders).toEqual([])
  })

  it('the router backstops a route that forgets one, and shows it promptly', () => {
    const src = readFileSync(resolve(__dirname, '..', 'router.tsx'), 'utf8')
    expect(src).toMatch(/defaultPendingComponent:/)
    const ms = /defaultPendingMs:\s*([0-9_]+)/.exec(src)
    expect(ms).not.toBeNull()
    expect(Number(ms![1].replaceAll('_', ''))).toBeLessThanOrEqual(250)
  })
})

describe('routes stream their page body instead of blocking the document', () => {
  const STREAMING = [
    'index.tsx',
    'events.index.tsx',
    'activity.tsx',
    'map.tsx',
    'saved.tsx',
  ]

  it.each(STREAMING)('%s primes its query without awaiting it', (name) => {
    const loader = loaderBody(source(name))
    expect(loader).toMatch(/queryClient\.(?:ensure|fetch|prefetch)\w*Quer\w*\(/)
    // `void` is required: returning the promise makes the router await it.
    expect(loader).not.toMatch(/^\s*loader: async/)
    expect(loader).not.toMatch(/\bawait\b/)
    expect(loader).toMatch(/\bvoid\b/)
  })

  it.each(STREAMING)('%s suspends under its own boundary', (name) => {
    const src = source(name)
    expect(src).toMatch(/<Suspense\b/)
    expect(src).toMatch(/useSuspense(?:Infinite)?Query\(/)
  })

  // /events/$did/$rkey and /venues/$did decide notFound() in the loader, before a
  // 200 goes out; /welcome reuses its preloaded match (`preloadStaleTime`).
  it('the routes that still block say why', () => {
    const blocking = routeModules().filter((name) => {
      const src = source(name)
      return (
        name !== ROOT &&
        isPageRoute(src) &&
        /^\s*loader:/m.test(src) &&
        !STREAMING.includes(name)
      )
    })
    expect(blocking.sort()).toEqual([
      'events.$did.$rkey.tsx',
      'venues.$did.tsx',
      'welcome.tsx',
    ])
  })
})
