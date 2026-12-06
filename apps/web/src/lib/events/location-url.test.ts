import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  LOCATION_FILTER_KEYS,
  geoClearPatch,
  toUrlFilters,
  urlFilterPatch,
} from './filter'

// Reads the sources: a new caller putting the location back on a URL breaks
// nothing a type or unit test can see.

const SRC = resolve(__dirname, '..', '..')
const ROUTES = resolve(SRC, 'routes')

function read(...parts: string[]): string {
  return readFileSync(resolve(SRC, ...parts), 'utf8')
}

function routeModules(): string[] {
  return readdirSync(ROUTES, { recursive: true, encoding: 'utf8' }).filter(
    (f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f),
  )
}

function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

// Bracket-counted, not regex: JSX nests, so a pattern would swallow a neighbouring prop.
function callArguments(source: string, head: string): string[] {
  const open = head.at(-1) === '{' ? '{' : '('
  const close = open === '{' ? '}' : ')'
  const out: string[] = []
  let from = 0
  for (;;) {
    const at = source.indexOf(head, from)
    if (at === -1) return out
    const start = at + head.length
    let depth = 1
    let end = start
    while (end < source.length && depth > 0) {
      if (source[end] === open) depth += 1
      else if (source[end] === close) depth -= 1
      end += 1
    }
    out.push(source.slice(start, end - 1))
    from = start
  }
}

describe('the location never reaches a URL (VEN-1085)', () => {
  it('leaves every geo param out of what a route validates', () => {
    const filters = toUrlFilters({
      q: 'drone',
      lat: 59.3293,
      lng: 18.0686,
      radius: 25,
      city: 'Stockholm',
    })
    for (const name of LOCATION_FILTER_KEYS) {
      expect(Object.keys(filters)).not.toContain(name)
    }
  })

  // /map's normalizer wraps toUrlFilters to add its scope flag; scope.test.ts
  // holds that wrapper to the same geo-free shape.
  it('validates the feed routes with a URL-only normalizer', () => {
    const validators: Record<string, string> = {
      'index.tsx': 'toUrlFilters',
      'events.index.tsx': 'toUrlFilters',
      'map.tsx': 'toMapSearch',
    }
    for (const [name, validator] of Object.entries(validators)) {
      const source = withoutComments(read('routes', name))
      expect(source, `${name} validates its search`).toContain(
        `validateSearch: ${validator}`,
      )
      expect(
        source,
        `${name} must not validate with toEventFilters`,
      ).not.toMatch(/validateSearch:\s*toEventFilters/)
    }
    expect(
      withoutComments(read('lib', 'map', 'scope.ts')),
      'toMapSearch is built on toUrlFilters',
    ).toMatch(/toUrlFilters\(data\)/)
  })

  it('scrubs a legacy link on every route a location filters', () => {
    for (const name of ['index.tsx', 'events.index.tsx', 'map.tsx']) {
      expect(withoutComments(read('routes', name))).toMatch(
        /(scrubLocationParams|locationParamScrub|scrubbedSearch)\(/,
      )
    }
  })

  it('writes no geo param into any navigate, link or redirect', () => {
    const offenders: string[] = []
    const files = [
      ...routeModules().map((name) => join('routes', name)),
      join('components', 'city-filter.tsx'),
      join('components', 'event-filters.tsx'),
      join('components', 'site-header.tsx'),
      join('components', 'mobile-nav.tsx'),
    ]
    for (const file of files) {
      const source = withoutComments(read(file))
      for (const head of ['navigate(', 'redirect(', 'search={']) {
        for (const argument of callArguments(source, head)) {
          for (const name of LOCATION_FILTER_KEYS) {
            if (new RegExp(`\\b${name}\\s*:`).test(argument)) {
              offenders.push(`${file}: ${head}…${name}`)
            }
          }
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('hands a Link the URL half of the located filters, not all of them', () => {
    expect(withoutComments(read('routes', 'index.tsx'))).toMatch(
      /<Link\s+to="\/events"\s+search=\{urlFilterPatch\(search\)\}/,
    )
  })

  it('keeps the geo params out of the filter bar’s hidden inputs', () => {
    const source = withoutComments(read('components', 'event-filters.tsx'))
    expect(source).toMatch(
      /function filterParamEntries[\s\S]*?LOCATION_FILTER_KEYS/,
    )
    // The page's own params feed the same submit, so they owe the same sieve.
    expect(source).toMatch(
      /function carriedParamEntries[\s\S]*?LOCATION_FILTER_KEYS/,
    )
  })

  it('strips the location out of a patch before it reaches a navigate', () => {
    expect(urlFilterPatch({ q: 'drone', lat: 59.33, lng: 18.06 })).toEqual({
      q: 'drone',
    })
    expect(Object.keys(urlFilterPatch(geoClearPatch()))).toEqual([])
    for (const name of ['index.tsx', 'events.index.tsx', 'map.tsx']) {
      const source = withoutComments(read('routes', name))
      expect(source, name).toContain('urlFilterPatch(patch)')
      expect(source, name).toContain('...urlFilterPatch(prev)')
    }
  })
})
