import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { EventLocationMaps } from './event-location-map'
import { LOCATOR_HEIGHT, LOCATOR_WIDTH, locatorFrame } from '#/lib/map/locator'
import { MARKER_BASE, MARKER_IDLE, MARKER_INTERACTIVE } from '#/lib/map/marker'

// VEN-1012. The locator map's whole point is that it is in the server's
// document — no renderer, no hydration, no WebGL — so the server's markup is
// where every claim about it belongs.

const TARGET = {
  label: "Larry's Corner, 35 Grindsgatan, Stockholm",
  lat: 59.3094253,
  lng: 18.0672932,
}

function markup(...targets: Array<typeof TARGET>) {
  return renderToStaticMarkup(
    <EventLocationMaps targets={targets.length ? targets : [TARGET]} />,
  )
}

// Just the anchor wrapping the map, which is the one whose destination and
// target this suite is about — the attribution links below it are ordinary
// outbound links and do open a new tab.
function mapAnchor(html: string): string {
  const open = html.indexOf('<a ')
  const close = html.indexOf('</a>')
  expect(open).toBeGreaterThanOrEqual(0)
  expect(close).toBeGreaterThan(open)
  return html.slice(open, close)
}

describe('EventLocationMap in a server render', () => {
  it('draws the map in the SSR document', () => {
    // Not behind ClientOnly or a lazy import, which is the difference from
    // /map: a cold open of a shared event link has the map in the first
    // response, and a browser that never hydrates still shows it.
    const html = markup()
    const frame = locatorFrame(TARGET.lat, TARGET.lng)
    expect(frame).not.toBeNull()
    const tiles = frame?.tiles ?? []
    expect(tiles.length).toBeGreaterThan(0)
    // Every tile of both layers — the knocked-back base and the labels over it.
    for (const tile of tiles) {
      expect(html).toContain(
        `World_Light_Gray_Base/MapServer/tile/${tile.z}/${tile.y}/${tile.x}`,
      )
      expect(html).toContain(
        `World_Light_Gray_Reference/MapServer/tile/${tile.z}/${tile.y}/${tile.x}`,
      )
    }
    expect(html.split('<img').length - 1).toBe(tiles.length * 2)
  })

  it('defers the tiles and keeps them out of the accessible name', () => {
    const html = markup()
    // The one section on the page whose requests a viewer may never need.
    expect(html).not.toContain('loading="eager"')
    expect(html.split('loading="lazy"').length - 1).toBe(
      (html.split('<img').length - 1) * 1,
    )
    // Decorative: the link carries the name, and a failed tile with an empty
    // alt renders as the themed background rather than a broken-image mark.
    expect(html).not.toMatch(/<img[^>]*alt="[^"]+"/)
  })

  it('caps the box at the frame and centres the frame inside it', () => {
    // Responsive by clipping, symmetrically, which is what keeps the pin
    // centred on a phone without measuring a viewport the server cannot see
    // or fetching a tile the phone will not show.
    const html = markup()
    expect(html).toContain(`max-width:${LOCATOR_WIDTH}px`)
    expect(html).toContain(`height:${LOCATOR_HEIGHT}px`)
    expect(html).toContain(`width:${LOCATOR_WIDTH}px`)
    expect(html).toContain('w-full')
    expect(html).toContain('left-1/2')
    expect(html).toContain('-translate-x-1/2')
    expect(html).toContain('overflow-hidden')
  })

  it('opens the viewer-neutral map destination, with no new tab', () => {
    // Same contract as MapLink, for the same reasons: one SSR document is
    // served to every device, so it can only carry the destination that works
    // on all of them — and `target="_blank"` baked in would leave a phone
    // that hands the link to its map app holding an empty tab.
    const anchor = mapAnchor(markup())
    expect(anchor).toContain(
      'href="https://www.google.com/maps/search/?api=1&amp;query=59.3094%2C18.0673"',
    )
    expect(anchor).not.toContain('target=')
    expect(anchor).not.toContain('rel=')
    expect(anchor).not.toContain('maps.apple.com')
    expect(anchor).not.toContain('geo:')
  })

  it('names the place the map shows, distinctly from the address link', () => {
    // MapLink renders `<label> — open in maps` for the same place, to the
    // same destination, in the page header. An identical name here is two
    // entries in a link list reading the same, and a Voice Control
    // disambiguation prompt instead of a direct hit.
    const html = markup()
    const label = TARGET.label.replace(/'/g, '&#x27;')
    expect(html).toContain(`aria-label="Map of ${label} — open in maps"`)
    expect(html).not.toContain(`aria-label="${label} — open in maps"`)
    // Still contains the address, so voice control matches what is on screen.
    expect(html).toContain(label)
  })

  it('marks the place without offering a state the pin cannot enter', () => {
    // /map's markers are buttons: hovering one previews the selected fill.
    // This pin is one decorative span in a link — there is nothing to
    // select, so wearing the hover would promise a selection that never
    // arrives. MARKER_INTERACTIVE is what the two maps differ by.
    const html = markup()
    expect(html).toContain(MARKER_IDLE)
    expect(html).not.toContain(MARKER_INTERACTIVE)
    expect(html).not.toContain('hover:bg-foreground')
    // Still the same mark as /map's, which is the point of sharing them.
    expect(html).toContain(MARKER_BASE)
  })

  it('carries the tile provider attribution, outside the map link', () => {
    // The attribution is a licence obligation, and it is itself two links —
    // which cannot be nested inside the anchor that wraps the map. Nested
    // anchors are also not what the parser builds: it closes the outer one,
    // so the map would stop being a link at all.
    const html = markup()
    expect(html).toContain('esri.com')
    expect(html).toContain('openstreetmap.org/copyright')
    // Nothing nested inside the map's own anchor — the parser would close it
    // at the inner one and the map would stop being a link at all.
    expect(mapAnchor(html).slice('<a '.length)).not.toContain('<a ')
  })

  it('states the attribution once, however many maps there are', () => {
    // A record naming two venues draws two maps, and the licence sentence
    // belongs to the tiles rather than to either of them — printed per map
    // it is the same sentence twice under one event.
    const second = { label: 'Fylkingen, Stockholm', lat: 59.3157, lng: 18.0598 }
    const html = markup(TARGET, second)
    // Summed per target, not doubled: a frame holds 3×2 tiles only when the
    // coordinate falls mid-tile on both axes, so two places in the same city
    // routinely differ (4 and 6 both occur around Stockholm). Doubling one
    // count passes only while the fixtures happen to agree.
    const baseTiles = [TARGET, second].reduce(
      (n, t) => n + (locatorFrame(t.lat, t.lng)?.tiles.length ?? 0),
      0,
    )
    expect(html.split('World_Light_Gray_Base').length - 1).toBe(baseTiles)
    expect(html.split('aria-label=').length - 1).toBe(2)
    expect(html.split('esri.com').length - 1).toBe(1)
  })

  it('captions every map with the place it shows', () => {
    // The addresses live in the page header, a scroll above this section, so
    // an uncaptioned map leaves a sighted viewer to infer which of them it
    // is — and a record naming two venues where only one carries a
    // coordinate draws exactly one map under a header listing both, so
    // "caption only when there are two maps" answers the wrong question.
    const second = { label: 'Fylkingen, Stockholm', lat: 59.3157, lng: 18.0598 }
    const label = TARGET.label.replace(/'/g, '&#x27;')
    expect(markup()).toContain(`>${label}</p>`)

    const two = markup(TARGET, second)
    expect(two).toContain(`>${label}</p>`)
    expect(two).toContain(`>${second.label}</p>`)
    // Record text, so it has to be able to break — see layout-overflow.
    expect(two).toContain('wrap-anywhere')
  })

  it('draws nothing for a coordinate no map should be drawn for', () => {
    // 0,0 is this corpus's missing-coordinate sentinel, so a map of the
    // Atlantic would be a confident wrong answer. locatorTargets filters the
    // lines that have no coordinate at all; this is the belt for one that
    // parsed and then failed the map's own gate.
    //
    // Nothing at all, not an empty frame and not a bare tile licence under
    // no tiles — which is what gating the attribution on the target count
    // rather than on the frames would have left behind.
    expect(markup({ label: 'nowhere', lat: 0, lng: 0 })).toBe('')
    expect(markup({ label: 'bad', lat: 91, lng: 18 })).toBe('')
    expect(markup({ label: 'nan', lat: Number.NaN, lng: 18 })).toBe('')
  })

  it('reaches no renderer from anywhere on the event page', () => {
    // The reason this component exists rather than reusing EventMap.
    // maplibre is ~900 kB and touches `window` on construction, and /map
    // keeps it off every other route through a lazy, client-only mount. An
    // innocent-looking import anywhere in this page's graph undoes that.
    //
    // The whole graph, not the four files this change touched. Checking only
    // those would have gone on passing while this very diff put
    // lib/map/style.ts — the one module that names maplibre-gl at all — on
    // the event page's import graph for the first time. style.ts is safe
    // today because its import is `import type`, which is erased; what the
    // walk has to notice is the day it stops being type-only.
    const SRC = resolve(__dirname, '..')
    const ROUTE = resolve(SRC, 'routes/events.$did.$rkey.tsx')

    // `#/x` is this repo's alias for `src/x` (package.json `imports`).
    // Relative specifiers resolve against the importing file. Anything else
    // is a package, which is the thing being tested for.
    function resolveModule(from: string, specifier: string): string | null {
      const base = specifier.startsWith('#/')
        ? resolve(SRC, specifier.slice(2))
        : specifier.startsWith('.')
          ? resolve(dirname(from), specifier)
          : null
      if (base === null) return null
      for (const candidate of [
        base,
        `${base}.ts`,
        `${base}.tsx`,
        `${base}/index.ts`,
        `${base}/index.tsx`,
      ]) {
        // isFile, not existsSync: `resolve()` strips a trailing slash, so a
        // directory specifier (`#/lib/map`, were a barrel ever added) matches
        // the bare `base` candidate and the walk reads a directory.
        if (existsSync(candidate) && statSync(candidate).isFile()) {
          return candidate
        }
      }
      return null
    }

    // Static value imports only. Type imports are erased by the compiler and
    // never reach a bundle; a dynamic `import()` is its own chunk, which is
    // exactly how /map holds the renderer at arm's length — counting either
    // would make this assert something the bundler does not do.
    //
    // Read through the TypeScript parser, like layout-overflow.test.ts and
    // for the same reason. The regex this replaces stripped type imports
    // with a lazy `[\s\S]*?` reaching for the next string literal, so a type
    // alias with no string in its body (`export type Thing = { a: number }`)
    // swallowed the import after it — dropping that edge, and with it
    // everything the walk would have found behind it. A guard that can lose
    // an edge silently is worse than no guard.
    function valueSpecifiers(file: string, source: string): string[] {
      const parsed = ts.createSourceFile(
        file,
        source,
        ts.ScriptTarget.Latest,
        true,
        file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
      )
      const out: string[] = []
      for (const statement of parsed.statements) {
        // A bare `import 'x'` has no clause at all and is a value import.
        if (
          ts.isImportDeclaration(statement) &&
          !statement.importClause?.isTypeOnly &&
          ts.isStringLiteral(statement.moduleSpecifier)
        ) {
          out.push(statement.moduleSpecifier.text)
        }
        if (
          ts.isExportDeclaration(statement) &&
          !statement.isTypeOnly &&
          statement.moduleSpecifier &&
          ts.isStringLiteral(statement.moduleSpecifier)
        ) {
          out.push(statement.moduleSpecifier.text)
        }
      }
      return out
    }

    const seen = new Set<string>()
    const offenders: string[] = []
    const walk = (file: string) => {
      if (seen.has(file)) return
      seen.add(file)
      for (const specifier of valueSpecifiers(
        file,
        readFileSync(file, 'utf8'),
      )) {
        if (/^maplibre-gl(\/|$)/.test(specifier)) {
          offenders.push(`${file} imports ${specifier}`)
          continue
        }
        const next = resolveModule(file, specifier)
        if (next) walk(next)
      }
    }
    walk(ROUTE)

    expect(offenders).toEqual([])
    // The walk reached the page, not just its entry file — a resolver that
    // silently returns null for everything would pass the assertion above.
    expect(seen.size).toBeGreaterThan(10)
    expect(seen).toContain(resolve(SRC, 'components/event-location-map.tsx'))
    expect(seen).toContain(resolve(SRC, 'lib/map/locator.ts'))
    expect(seen).toContain(resolve(SRC, 'lib/map/style.ts'))
  })
})
