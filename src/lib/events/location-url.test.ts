import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  LOCATION_FILTER_KEYS,
  geoClearPatch,
  toUrlFilters,
  urlFilterPatch,
} from './filter'

// VEN-1085: the viewer's location must not reach a URL. A query string is the
// one piece of app state people hand to each other — in a chat, a bookmark, a
// screenshot — and `?lat=59.3293&lng=18.0686` is where somebody lives.
//
// The unit tests beside this one cover the pieces (toUrlFilters reads no
// location, the scrub takes one off an arriving URL, the store is what the
// filters are located from). What they cannot see is a *new* caller putting
// it back: a route that validates its search with the full normalizer, a
// control that patches `lat` into a navigate, a link built with a city on it.
// Each of those is one line, breaks nothing a type or a unit test can see, and
// leaks every link the viewer shares from then on. So this reads the sources.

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

// Comments talk about `?lat=` constantly — they are the record of why this
// rule exists — so they are stripped before anything is matched.
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

// What each `head` (`navigate(`, `search={`, …) is handed, by counting
// brackets rather than by regex: JSX nests, so a pattern that stopped at the
// first `}` or ran a fixed distance would read a neighbouring prop's callback
// as part of this one's value — which is how the first version of this test
// failed on the radius picker.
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
    // The gate the whole change rests on: with these keys absent from a
    // route's search, no component can read one off the URL and no navigate
    // can write one back, because the router rebuilds the query string from
    // the validated object.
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

  it('validates the feed routes with the URL-only normalizer', () => {
    // toEventFilters is the server fn's — it reads the location out of an RPC
    // payload, where it is nobody's to share. A route reaching for it would
    // make the geo params readable off a URL again, which is the first half
    // of putting them back in one.
    for (const name of ['index.tsx', 'events.index.tsx', 'map.tsx']) {
      const source = withoutComments(read('routes', name))
      expect(source, `${name} validates its search`).toContain(
        'validateSearch: toUrlFilters',
      )
      expect(
        source,
        `${name} must not validate with toEventFilters`,
      ).not.toMatch(/validateSearch:\s*toEventFilters/)
    }
  })

  it('scrubs a legacy link on every route a location filters', () => {
    // The URLs this app did not write. Each of these three is a destination
    // links in the wild point at, carrying the coordinates of whoever made
    // them — honouring those is out of the question, and leaving them in the
    // address bar is a leak the viewer did not make.
    for (const name of ['index.tsx', 'events.index.tsx', 'map.tsx']) {
      expect(withoutComments(read('routes', name))).toMatch(
        /(scrubLocationParams|locationParamScrub|scrubbedSearch)\(/,
      )
    }
  })

  it('writes no geo param into any navigate, link or redirect', () => {
    // The three ways app state becomes a URL: a navigate, a redirect, and a
    // Link's own `search`. A geo key inside one of their arguments is the
    // leak — and the only reason to read the *arguments* rather than the file
    // is that a geo key elsewhere in these modules is legitimate: a store
    // write is built out of `lat:` and `lng:` too, and that is the whole
    // point of the change.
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
    // The hole in the scan above: it reads the *keys* inside a `search={…}`, so a
    // pre-built object carrying the location passes it. For You's "try the same
    // search across all events" was exactly that — the component's `search` is the
    // located filters, and router-core merges a Link's search into the location it
    // builds rather than running the destination's validateSearch over it, so the
    // href came out with `lat`/`lng`/`city` on it. The location needs no carrying:
    // /events reads the same store.
    expect(withoutComments(read('routes', 'index.tsx'))).toMatch(
      /<Link\s+to="\/events"\s+search=\{urlFilterPatch\(search\)\}/,
    )
  })

  it('keeps the geo params out of the filter bar’s hidden inputs', () => {
    // A pre-hydration submit is a native GET that rebuilds the query string
    // from this form's named controls. The bar is handed the *located*
    // filters, so without the exclusion the location would go out as hidden
    // inputs and land in the URL — the one path that bypasses the router
    // entirely.
    const source = withoutComments(read('components', 'event-filters.tsx'))
    expect(source).toMatch(
      /function filterParamEntries[\s\S]*?LOCATION_FILTER_KEYS/,
    )
  })

  it('strips the location out of a patch before it reaches a navigate', () => {
    // The belt beside validateSearch's braces: a control may well patch the
    // location (the summary line's Clear location reports exactly that), and
    // what must not happen is the patch being handed to a navigate, which
    // would put a coordinate in the address bar for the length of one
    // navigation even though the next read would drop it.
    expect(urlFilterPatch({ q: 'drone', lat: 59.33, lng: 18.06 })).toEqual({
      q: 'drone',
    })
    expect(Object.keys(urlFilterPatch(geoClearPatch()))).toEqual([])
    // And every route's apply goes through it — on the way in, and on the
    // search it merges into, which is the raw params merged with the
    // validated ones rather than the validated ones alone.
    for (const name of ['index.tsx', 'events.index.tsx', 'map.tsx']) {
      const source = withoutComments(read('routes', name))
      expect(source, name).toContain('urlFilterPatch(patch)')
      expect(source, name).toContain('...urlFilterPatch(prev)')
    }
  })
})
