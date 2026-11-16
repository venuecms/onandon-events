import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { relative, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import {
  COLUMN_TITLE_GAP,
  DISCOVERY_RAIL_ASIDE,
  DISCOVERY_RAIL_MEDIA,
  EVENT_DETAIL_COLUMNS,
  EVENT_GRID,
  FEED_EMPTY_PANEL,
  LANDING_COLUMNS,
  LANDING_FEED_GRID,
  SEARCH_COLUMNS,
  SEARCH_FEED_GRID,
  SEARCH_TAGS_ASIDE,
  SEARCH_TAGS_MEDIA,
  TITLELESS_COLUMN_OFFSET,
  VENUE_COLUMNS,
  VENUE_FEED_GRID,
  eventDetailCells,
} from './layout'
import {
  SRC,
  classNameOf,
  eachNode,
  enclosingElements,
  parse,
  sourceFiles,
  resolvedClasses,
} from '#/test/source-scan'

// Three across rather than four (VEN-1018): the row width is what decides a
// card's size — inside the root's 1400px container four tracks are 323px wide
// and three are 437px. The number is only ever visible as a Tailwind class.
const WIDEST_ROW = 3

const COLUMNS = /grid-cols-|\[grid-template-columns:/

// Deliberately a lookup with no fallback: a prefix that isn't here means the
// ladder can no longer be read by sorting min-widths, and guessing a position
// for it would leave a `max-xl:grid-cols-4` green.
const BREAKPOINTS = new Map([
  ['', 0],
  ['sm:', 640],
  ['md:', 768],
  ['lg:', 1024],
  ['xl:', 1280],
  ['2xl:', 1536],
])

/**
 * Split at the last colon that isn't inside brackets —
 * `xl:[grid-template-columns:repeat(4,…)]` carries a colon in its own value.
 */
function splitVariants(token: string): { prefix: string; utility: string } {
  let depth = 0
  let cut = -1
  for (let i = 0; i < token.length; i += 1) {
    const char = token[i]
    if (char === '[' || char === '(') depth += 1
    else if (char === ']' || char === ')') depth -= 1
    else if (char === ':' && depth === 0) cut = i
  }
  return { prefix: token.slice(0, cut + 1), utility: token.slice(cut + 1) }
}

/**
 * Anything that sets a column count and can't be placed is thrown on, never
 * skipped: `xl:grid-cols-4!`, `xl:grid-cols-[repeat(4,minmax(0,1fr))]` and the
 * same list written as `xl:[grid-template-columns:…]` all do it.
 */
function columnLadder(classes: string): Array<{ from: number; cols: number }> {
  const steps: Array<{ from: number; cols: number }> = []
  for (const token of classes.split(/\s+/).filter(Boolean)) {
    const { prefix, utility: written } = splitVariants(token)
    // `!` either end is Tailwind's important modifier, v4's and v3's — it
    // changes the cascade, not the column count.
    const utility = written.replace(/^!/, '').replace(/!$/, '')
    // An arbitrary `[grid-template-columns:…]` sets the same thing by another name.
    if (!COLUMNS.test(utility)) continue
    const count = /^grid-cols-(\d+)$/.exec(utility)
    if (!count) {
      throw new Error(
        `unreadable column count "${token}" in "${classes}" — ` +
          'an arbitrary track list says nothing about how many cards a row holds',
      )
    }
    const from = BREAKPOINTS.get(prefix)
    if (from === undefined) {
      throw new Error(
        `unreadable breakpoint "${prefix}" in "${classes}" — ` +
          'teach BREAKPOINTS where it starts, or say the width another way',
      )
    }
    steps.push({ from, cols: Number(count[1]) })
  }
  return steps.sort((a, b) => a.from - b.from)
}

// A grid of these is a row of events; any other grid is somebody else's layout.
const CARDS = new Set(['EventCard', 'CardBody'])

function tagName(element: ts.JsxOpeningElement | ts.JsxSelfClosingElement) {
  return element.tagName.getText()
}

/**
 * Opening tags only. A self-closing element's `parent` is whatever contains it,
 * so walking that would hand it every card its *siblings* render.
 */
function holdsCard(element: ts.Node): element is ts.JsxOpeningElement {
  if (!ts.isJsxOpeningElement(element)) return false
  if (CARDS.has(tagName(element))) return false
  let found = false
  // From the JsxElement, so the children are in the walk.
  eachNode(element.parent, (node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      CARDS.has(tagName(node))
    ) {
      found = true
    }
  })
  return found
}

describe('the event grid', () => {
  it('tops out at three cards per row', () => {
    const ladder = columnLadder(EVENT_GRID)
    expect(ladder.length).toBeGreaterThan(0)
    expect(Math.max(...ladder.map((step) => step.cols))).toBe(WIDEST_ROW)
  })

  it('is three on the widest screen, not on the way to something else', () => {
    // Not implied by the cap above: `lg:grid-cols-3 xl:grid-cols-2` never
    // exceeds three and still leaves a desktop with two.
    const ladder = columnLadder(EVENT_GRID)
    expect(ladder.at(-1)?.cols).toBe(WIDEST_ROW)
  })

  it('the venue feed grid waits for xl before going three across', () => {
    // The same three-across ceiling, reached at xl rather than lg because 340px
    // of the row belongs to the News rail. The exact ladder, not just the cap,
    // since EVENT_GRID satisfies a cap-only check.
    expect(columnLadder(VENUE_FEED_GRID)).toEqual([
      { from: 640, cols: 2 },
      { from: 1280, cols: WIDEST_ROW },
    ])
  })

  it('reads a ladder in any order, and refuses one it cannot place', () => {
    // The guards above are only worth what the parse is.
    expect(columnLadder('grid xl:grid-cols-4 gap-5 sm:grid-cols-2')).toEqual([
      { from: 640, cols: 2 },
      { from: 1280, cols: 4 },
    ])
    expect(columnLadder('grid-cols-1 lg:grid-cols-3')).toEqual([
      { from: 0, cols: 1 },
      { from: 1024, cols: 3 },
    ])
    // A colon inside an arbitrary value is not a variant separator.
    expect(splitVariants('xl:[grid-template-columns:repeat(4,1fr)]')).toEqual({
      prefix: 'xl:',
      utility: '[grid-template-columns:repeat(4,1fr)]',
    })
    for (const unreadable of [
      'min-[1700px]:grid-cols-4',
      'max-xl:grid-cols-4',
      'xl:dark:grid-cols-4',
    ]) {
      expect(() => columnLadder(unreadable)).toThrow(/unreadable breakpoint/)
    }
    // An important modifier is still a column count, so it is read rather than
    // refused — the cap above is what catches it.
    for (const important of ['xl:grid-cols-4!', 'xl:!grid-cols-4']) {
      expect(columnLadder(important)).toEqual([{ from: 1280, cols: 4 }])
    }
    for (const unreadable of [
      'xl:grid-cols-[repeat(4,minmax(0,1fr))]',
      'xl:[grid-template-columns:repeat(4,minmax(0,1fr))]',
      'lg:grid-cols-subgrid',
    ]) {
      expect(() => columnLadder(unreadable)).toThrow(/unreadable column count/)
    }
  })

  it('is the only row width any event-card list declares', () => {
    // Scoped to the elements that hold cards, not the modules that mention
    // them: a seven-column calendar is not a row of events. Any ancestor
    // counts, since a column count on the frame around the feed decides the
    // track widths too. Classes are resolved through a local `const`. An
    // imported constant resolves to nothing on purpose: layout.ts is the
    // blessed source.
    const grids: string[] = []
    const offenders: string[] = []
    for (const path of sourceFiles()) {
      const source = parse(path)
      eachNode(source, (node) => {
        if (!holdsCard(node)) return
        grids.push(relative(SRC, path))
        const className = classNameOf(node)
        if (!className) return
        for (const value of resolvedClasses(source, className)) {
          if (value.split(/\s+/).some((token) => COLUMNS.test(token))) {
            offenders.push(`${relative(SRC, path)}: ${value}`)
          }
        }
      })
    }
    expect(offenders).toEqual([])
    // A scan keyed on component names passes vacuously the day the card is renamed.
    expect([...new Set(grids)]).toEqual(
      expect.arrayContaining([
        'components/event-sections.tsx',
        'components/skeletons.tsx',
      ]),
    )
  })
})

// The xl breakpoint is written twice, in a class and in a media query, with
// nothing at runtime able to compare them. These are what compare them.
describe('DISCOVERY_RAIL_MEDIA', () => {
  it('extends the venue grid rather than restating it', () => {
    // Two guards depend on LANDING_COLUMNS being VENUE_COLUMNS plus the xl
    // track, so decoupling them has to be a decision rather than a drift.
    expect(LANDING_COLUMNS.startsWith(`${VENUE_COLUMNS} `)).toBe(true)
  })

  it('is the breakpoint the landing grid grows its third track at', () => {
    // The grid is the authority: a rail painted at a width the grid has no
    // column for lands under the feed as a full-width block.
    const third = LANDING_COLUMNS.split(/\s+/).find((token) =>
      /^(\w+:)?grid-cols-\[[^\]]*_[^\]]*_[^\]]*\]$/.test(token),
    )
    expect(third, LANDING_COLUMNS).toBeTruthy()
    expect(splitVariants(third as string).prefix).toBe('xl:')
  })

  it('is the breakpoint the rail itself is hidden below', () => {
    // The breakpoint is read off DISCOVERY_RAIL_ASIDE, so the rail wears the
    // constant rather than a copy of its own.
    expect(DISCOVERY_RAIL_ASIDE.match(/^hidden (\w+):flex/)?.[1]).toBe('xl')
    expect(
      readFileSync(resolve(SRC, 'components', 'discovery-rail.tsx'), 'utf8'),
    ).toContain('<aside className={DISCOVERY_RAIL_ASIDE}>')
  })

  it('is the width Tailwind gives that breakpoint', () => {
    const require = createRequire(import.meta.url)
    const theme = readFileSync(require.resolve('tailwindcss/theme.css'), 'utf8')
    const xl = theme.match(/--breakpoint-xl:\s*([^;]+);/)?.[1].trim()
    expect(xl).toBeTruthy()
    expect(DISCOVERY_RAIL_MEDIA).toBe(`(min-width: ${xl})`)
    // Only true while styles.css leaves `xl` alone.
    expect(readFileSync(resolve(SRC, 'styles.css'), 'utf8')).not.toContain(
      '--breakpoint-xl',
    )
  })
})

// Narrower than EVENT_GRID because it sits in one track of the three-column
// page, not because anyone changed their mind about how wide a row should be.
describe('the landing feed grid', () => {
  it('is narrower than the full-width one, and never wider', () => {
    const landing = Math.max(
      ...columnLadder(LANDING_FEED_GRID).map((s) => s.cols),
    )
    expect(landing).toBeLessThan(WIDEST_ROW)
    // And it is a real ladder — `grid gap-5` alone would pass the line above
    // with a one-column feed nobody asked for.
    expect(landing).toBeGreaterThan(1)
  })
})

// Two thirds for the cards and a third for the tag cloud, which is three
// numbers written in four places: the track list, the breakpoint the tracks
// appear at, the one the cloud is painted at, and the one it fetches at.
describe('the All Events columns', () => {
  /** The `grid` token itself, which carries the breakpoint the tracks start at. */
  function gridToken(classes: string): string {
    const token = classes
      .split(/\s+/)
      .find((candidate) => /^(\w+:)?grid$/.test(candidate))
    expect(token, classes).toBeTruthy()
    return token as string
  }

  it('gives the cards two thirds of the row and the cloud the third', () => {
    const tracks = SEARCH_COLUMNS.split(/\s+/).find((token) =>
      /^(\w+:)?grid-cols-\[/.test(token),
    )
    expect(tracks, SEARCH_COLUMNS).toBeTruthy()
    const fractions = [...(tracks as string).matchAll(/([\d.]+)fr/g)].map(
      (match) => Number(match[1]),
    )
    expect(fractions).toHaveLength(2)
    expect(fractions[0] / fractions[1]).toBe(2)
  })

  it('paints the cloud only at a width the grid has a track for', () => {
    // A column painted where the grid is still a single stacked cell lands
    // under the feed as a full-width block — the rail's failure, on this page.
    expect(SEARCH_TAGS_ASIDE.match(/^hidden (\w+):block$/)?.[1]).toBe(
      splitVariants(gridToken(SEARCH_COLUMNS)).prefix.replace(':', ''),
    )
  })

  it('starts the feed track level with the cloud’s title', () => {
    // The shapes in that track with no heading of their own wear the offset,
    // which only lines up while the two breakpoints are the same one.
    expect(splitVariants(TITLELESS_COLUMN_OFFSET).prefix).toBe(
      splitVariants(gridToken(SEARCH_COLUMNS)).prefix,
    )
  })

  it('offers the offset to the track rather than wearing it', () => {
    // The regression: the whole track wore `lg:mt-10` while the grid inside it
    // also drew a day heading, so "Today" sat a title row below the cloud's.
    // Which shapes spend it is theirs to decide, so the page may name it once
    // — as the `titleless` it hands down — and nowhere else.
    const source = parse(resolve(SRC, 'routes', 'events.index.tsx'))
    const named: string[] = []
    const offered: string[] = []
    eachNode(source, (node) => {
      if (ts.isJsxAttribute(node) && node.name.getText() === 'titleless') {
        offered.push(node.getText())
      }
      if (!ts.isIdentifier(node)) return
      if (node.text !== 'TITLELESS_COLUMN_OFFSET') return
      // The import itself is not a use.
      if (ts.isImportSpecifier(node.parent)) return
      named.push(enclosingFunction(node))
    })
    expect(named).toEqual(['AllEvents'])
    // Both stand-ins, the results boundary, and the feed inside it — each
    // handed the one name rather than a constant of its own.
    expect(offered).toEqual(Array(4).fill('titleless={titleless}'))
  })

  it('spends it on both of the shapes that draw no heading at all', () => {
    // The two EventResults paints itself: the empty panel, and the wrapper
    // around a stranded pager whose failure line is then the track's top row.
    // FeedBody and the stand-ins are covered by their own suites; these two
    // are written here and rendered by no test.
    const source = parse(resolve(SRC, 'routes', 'events.index.tsx'))
    const spent: string[] = []
    eachNode(source, (node) => {
      if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node))
        return
      if (enclosingFunction(node) !== 'EventResults') return
      const className = classNameOf(node)?.getText() ?? ''
      if (/\btitleless\b/.test(className)) spent.push(className)
    })
    expect(spent).toHaveLength(2)
    expect(spent.filter((c) => c.includes('EMPTY_PANEL'))).toHaveLength(1)
    expect(spent.filter((c) => c.includes('stranded'))).toHaveLength(1)
  })

  it('fetches at the width Tailwind gives that breakpoint', () => {
    // The class and the media query are the same decision with nothing at
    // runtime able to compare them. This is what compares them.
    const require = createRequire(import.meta.url)
    const theme = readFileSync(require.resolve('tailwindcss/theme.css'), 'utf8')
    const prefix = splitVariants(gridToken(SEARCH_COLUMNS)).prefix.replace(
      ':',
      '',
    )
    const width = theme
      .match(new RegExp(`--breakpoint-${prefix}:\\s*([^;]+);`))?.[1]
      .trim()
    expect(width).toBeTruthy()
    expect(SEARCH_TAGS_MEDIA).toBe(`(min-width: ${width})`)
    // Only true while styles.css leaves that breakpoint alone.
    expect(readFileSync(resolve(SRC, 'styles.css'), 'utf8')).not.toContain(
      `--breakpoint-${prefix}`,
    )
  })

  it('hands the skeleton the same row width the feed will land on', () => {
    // Which of the two grids All Events is on moves with the tag column, so
    // the placeholder cannot carry a constant of its own: one that stayed on
    // EVENT_GRID would re-flow every card the moment the real feed arrived.
    const source = parse(resolve(SRC, 'routes', 'events.index.tsx'))
    const widths = new Set<string>()
    eachNode(source, (node) => {
      if (!ts.isJsxAttribute(node)) return
      if (node.name.getText() !== 'gridClassName') return
      // Only the page's own, not EventResults forwarding its prop onward.
      if (enclosingFunction(node) !== 'AllEvents') return
      const value = node.initializer
      expect(value && ts.isJsxExpression(value), 'a literal row width').toBe(
        true,
      )
      widths.add((value as ts.JsxExpression).expression?.getText() ?? '')
    })
    // The skeleton's two branches and the feed itself, all off one name.
    expect(widths.size).toBe(1)
    expect([...widths][0]).toBeTruthy()
  })

  it('waits for xl before putting three cards in two thirds of the row', () => {
    // Three across at lg would be a 198px card. The exact ladder, not just the
    // cap, since EVENT_GRID satisfies a cap-only check.
    expect(columnLadder(SEARCH_FEED_GRID)).toEqual([
      { from: 640, cols: 2 },
      { from: 1280, cols: WIDEST_ROW },
    ])
  })
})

describe('eventDetailCells', () => {
  // Two shapes: the plain two-column body, and the capped split where each
  // column opens out onto two rows.

  it('opens both columns onto rows while the cap is on', () => {
    const cells = eventDetailCells(true)
    // `contents`, so the blocks inside become grid items of their own.
    expect(cells.media).toBe('contents')
    expect(cells.narrow).toBe('contents')
    // The cover and the description share the first row — the cover alone in
    // flow there, which is the whole of the cap.
    expect(cells.cover).toBe('lg:col-start-2 lg:row-start-1')
    expect(cells.prose).toContain('lg:col-start-1')
    expect(cells.prose).toContain('lg:row-start-1')
    expect(cells.facts).toBe('lg:col-start-2 lg:row-start-2')
    expect(cells.aside).toBe('lg:col-start-1 lg:row-start-2')
    // Stretched to the row the cover sized, and positioned, so the prose inside
    // can be laid out against it.
    expect(cells.prose).toContain('lg:self-stretch')
    expect(cells.prose).toContain('lg:relative')
    expect(EVENT_DETAIL_COLUMNS).toContain('items-start')
  })

  it('folds each column back into one stacked cell when the cap is off', () => {
    // Expanded or uncapped, the prose grows the first row, so anything still
    // pinned to the second would be pushed down the page to clear it.
    const cells = eventDetailCells(false)
    expect(cells.media).toBe(
      'flex flex-col gap-6 lg:col-start-2 lg:row-start-1',
    )
    expect(cells.narrow).toBe(
      'flex flex-col gap-6 lg:col-start-1 lg:row-start-1',
    )
    // Nothing of their own to place — the two cells above hold them.
    for (const cell of [cells.cover, cells.facts, cells.prose, cells.aside]) {
      expect(cell).toBe('')
    }
  })

  it('never leaves a block on a row its column has folded away', () => {
    // The failure both shapes exist to avoid: a cell addressing the second row
    // while its column is a single stacked cell on the first.
    const cells = eventDetailCells(false)
    expect(Object.values(cells).join(' ')).not.toContain('lg:row-start-2')
  })
})

// Where each column's first panel starts is a property of the page, decided by
// the gap under the title and whether the column has a title at all.
describe('the landing columns’ top edge', () => {
  // Read from the package rather than written down: `gap-4` means four of these.
  function spacingPx(): number {
    const require = createRequire(import.meta.url)
    const theme = readFileSync(require.resolve('tailwindcss/theme.css'), 'utf8')
    const step = theme.match(/--spacing:\s*([\d.]+)rem;/)?.[1]
    expect(step, 'tailwind no longer states --spacing in rem').toBeTruthy()
    return Number(step) * 16
  }

  /** The step count in a spacing utility — `lg:mt-10` is ten of them. */
  function steps(utility: string): number {
    const count = splitVariants(utility).utility.match(/-(\d+(?:\.\d+)?)$/)
    expect(count, `${utility} is not a spacing utility`).toBeTruthy()
    return Number((count as RegExpMatchArray)[1])
  }

  /** The gap tokens an element sets on both axes at once. */
  function gaps(classes: string): string[] {
    return classes.split(/\s+/).filter((token) => /^gap-\d/.test(token))
  }

  it('leaves the same space under every column title', () => {
    // A heading set in COLUMN_TITLE is a column title wherever it is written,
    // and the flex column it sits in is what spaces it from the panel below.
    // Checked by value, not by whether the constant was imported: a literal
    // `gap-4` is exactly what would be left behind the day COLUMN_TITLE_GAP
    // moves.
    const found: string[] = []
    const offenders: string[] = []
    for (const path of sourceFiles()) {
      if (!path.endsWith('.tsx')) continue
      const source = parse(path)
      eachNode(source, (node) => {
        if (!ts.isJsxOpeningElement(node)) return
        const title = classNameOf(node)
        // `COLUMN_TITLE` bare or composed — `cn(COLUMN_TITLE, 'wrap-anywhere')`
        // is as much a column title as the plain ones.
        if (!title || !wearsColumnTitle(title)) return
        const file = relative(SRC, path)
        // Not simply the parent: a title can share a row with something
        // trailing it, and that row's `gap-x-4` spaces the two horizontally
        // instead.
        const spacer = enclosingElements(node).find((element) => {
          const className = classNameOf(element)
          if (!className) return false
          const classes = resolvedClasses(source, className, LENT).join(' ')
          return classes.includes('flex-col') && gaps(classes).length > 0
        })
        if (!spacer) {
          offenders.push(`${file}: a COLUMN_TITLE in nothing that spaces it`)
          return
        }
        found.push(file)
        const className = classNameOf(spacer) as ts.Node
        const classes = resolvedClasses(source, className, LENT).join(' ')
        if (!gaps(classes).includes(COLUMN_TITLE_GAP)) {
          offenders.push(`${file}: ${gaps(classes).join(' ')}`)
        }
      })
    }
    expect(offenders).toEqual([])
    // A walk keyed on the constant's name passes vacuously the day someone
    // renames it.
    expect([...new Set(found)].sort()).toEqual(
      expect.arrayContaining([
        'components/activity-feed.tsx',
        'components/discovery-rail.tsx',
        'components/event-sections.tsx',
        // The composed one, so the `cn(...)` arm above cannot rot unnoticed.
        'routes/events.$did.$rkey.tsx',
      ]),
    )
  })

  it('gives the skeleton titles the real ones’ gap and height', () => {
    // Both halves of the row are checked, because each has drifted once:
    // TopicCloudBars kept `gap-3` when TopicCloud moved to COLUMN_TITLE_GAP,
    // and Section still reserved `h-9 sm:h-12` from when the headings were
    // `text-4xl`.
    const styles = readFileSync(resolve(SRC, 'styles.css'), 'utf8')
    const title = Number(styles.match(/--text-lg:\s*(\d+)px;/)?.[1])
    expect(title, 'styles.css no longer sets --text-lg in px').toBeTruthy()
    const source = parse(resolve(SRC, 'components', 'skeletons.tsx'))
    const spaced = new Set<string>()
    const measured = new Set<string>()
    const offenders: string[] = []
    const classesOf = (
      node: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
    ): string => {
      const className = classNameOf(node)
      return className ? resolvedClasses(source, className, LENT).join(' ') : ''
    }
    eachNode(source, (node) => {
      if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node))
        return
      const owner = enclosingFunction(node)
      if (!TITLED_COLUMN_BARS.has(owner)) return
      const classes = classesOf(node)
      if (classes.includes('flex-col') && gaps(classes).length > 0) {
        // The outermost one only: the rows inside a panel space its own contents.
        if (spaced.has(owner)) return
        spaced.add(owner)
        if (!gaps(classes).includes(COLUMN_TITLE_GAP)) {
          offenders.push(`${owner} gap: ${gaps(classes).join(' ')}`)
        }
        return
      }
      // The heading bar is the first in the component — the chips in
      // TopicCloudBars are bars too, and take their height from the chip class.
      if (node.tagName.getText() !== 'Bar' || measured.has(owner)) return
      measured.add(owner)
      const heights = classes
        .split(/\s+/)
        .filter((token) => /^(\w+:)?h-\d/.test(token))
      if (heights.length === 0) {
        offenders.push(`${owner} height: none stated`)
        return
      }
      for (const height of heights) {
        if (steps(height) * spacingPx() !== title) {
          offenders.push(`${owner} height: ${height}`)
        }
      }
    })
    expect(offenders).toEqual([])
    // Both walks reached all four, so neither passes by matching nothing.
    expect([...spaced].sort()).toEqual([...TITLED_COLUMN_BARS].sort())
    expect([...measured].sort()).toEqual([...TITLED_COLUMN_BARS].sort())
  })

  it('drops a titleless column by exactly the title row it is missing', () => {
    // The whole of why `lg:mt-10` is 10.
    const styles = readFileSync(resolve(SRC, 'styles.css'), 'utf8')
    const size = styles.match(/--text-lg:\s*(\d+)px;/)?.[1]
    expect(size, 'styles.css no longer sets --text-lg in px').toBeTruthy()
    // Unitless, so the line box is the font size exactly: a `1.5` or `32px`
    // would make the title row taller than the text and the offset short by the
    // difference.
    expect(styles).toContain('--text-lg--line-height: 1;')
    const titleRow = Number(size) + steps(COLUMN_TITLE_GAP) * spacingPx()
    expect(steps(TITLELESS_COLUMN_OFFSET) * spacingPx()).toBe(titleRow)
  })

  it('drops it only where the columns stand side by side', () => {
    // Below the width LANDING_COLUMNS becomes a grid at, the columns are a
    // stack: the offset would be a 40px hole above an empty state on a phone.
    const grid = LANDING_COLUMNS.split(/\s+/).find((token) =>
      /^(\w+:)?grid$/.test(token),
    )
    expect(grid, LANDING_COLUMNS).toBeTruthy()
    expect(splitVariants(TITLELESS_COLUMN_OFFSET).prefix).toBe(
      splitVariants(grid as string).prefix,
    )
  })

  it('is worn by every empty panel the feed track can paint', () => {
    // The offset belongs to the position, not to one branch of one component: a
    // sixth empty state copied from one of the five is how it comes apart
    // again. By component, because the route's error boundary paints the same
    // box full-page.
    const path = resolve(SRC, 'routes', 'index.tsx')
    const source = parse(path)
    const found = new Set<string>()
    const offenders: string[] = []
    eachNode(source, (node) => {
      if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node))
        return
      const className = classNameOf(node)
      if (!className) return
      const classes = resolvedClasses(source, className, LENT).join(' ')
      if (!classes.includes('border-dashed')) return
      const owner = enclosingFunction(node)
      if (!FEED_TRACK.has(owner)) return
      found.add(owner)
      if (!classes.includes(TITLELESS_COLUMN_OFFSET)) {
        offenders.push(`${owner}: ${classes}`)
      }
    })
    expect(offenders).toEqual([])
    expect([...found].sort()).toEqual([...FEED_TRACK].sort())
  })

  it('is worn by the venue page’s empty feed too', () => {
    // The same track on the other page that has one: the News rail carries a
    // COLUMN_TITLE, so "no events from this venue" rides the same 40px.
    // Separate from the walk above, which only reads index.tsx.
    const source = parse(resolve(SRC, 'routes', 'venues.$did.tsx'))
    const panels: string[] = []
    eachNode(source, (node) => {
      if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node))
        return
      const className = classNameOf(node)
      if (!className) return
      const classes = resolvedClasses(source, className, LENT).join(' ')
      if (!classes.includes('border-dashed')) return
      if (enclosingFunction(node) !== 'VenuePage') return
      panels.push(classes)
    })
    expect(panels).toHaveLength(1)
    expect(panels[0]).toContain(TITLELESS_COLUMN_OFFSET)
    // And that the rail beside it really is the titled column this lines up with.
    expect(VENUE_COLUMNS).toContain('lg:grid')
    expect(
      readFileSync(resolve(SRC, 'components', 'venue-news.tsx'), 'utf8'),
    ).toContain('COLUMN_TITLE')
  })

  it('names the components that actually sit in that track', () => {
    // Whatever the page puts in the grid's first cell is in the feed track, and
    // one arriving there unknown to FEED_TRACK would be skipped by the walk
    // above. Read off the grids rather than the `feedColumn` variable:
    // SignedOutLanding renders PublicFeedColumn into the cell directly.
    const source = parse(resolve(SRC, 'routes', 'index.tsx'))
    const grids: ts.JsxElement[] = []
    eachNode(source, (node) => {
      if (!ts.isJsxElement(node)) return
      if (classNameOf(node.openingElement)?.getText() === 'LANDING_COLUMNS') {
        grids.push(node)
      }
    })
    // Both of them — the signed-in grid and SignedOutLanding's.
    expect(grids).toHaveLength(2)
    const inTrack = new Set<string>()
    for (const grid of grids) {
      const cell = grid.children.find((child) => {
        if (ts.isJsxText(child)) return !child.containsOnlyTriviaWhiteSpaces
        // `{/* … */}` is an expression holding nothing.
        if (ts.isJsxExpression(child)) return child.expression !== undefined
        return true
      })
      expect(cell, 'a LANDING_COLUMNS grid with no first cell').toBeTruthy()
      const names = trackComponents(source, cell as ts.JsxChild)
      expect(
        names.length,
        `unreadable first cell: ${cell?.getText()}`,
      ).toBeGreaterThan(0)
      for (const name of names) inTrack.add(name)
    }
    // The skeleton is in the track too, and is the one thing there that paints
    // no empty panel of its own.
    expect([...inTrack].sort()).toEqual(
      [...FEED_TRACK, 'FeedColumnSkeleton'].sort(),
    )
  })
})

// The one column with no title row of its own.
const FEED_TRACK = new Set(['YourFeed', 'PublicFeedColumn'])

// A heading bar over a panel, in the shape of one of the real titled columns.
const TITLED_COLUMN_BARS = new Set([
  'Section',
  'ActivityColumnBars',
  'FollowSuggestionBars',
  'TopicCloudBars',
  'NewsColumnBars',
])

/** The component name an element is, if it is one. */
function componentName(node: ts.Node): string | undefined {
  if (ts.isJsxElement(node)) return node.openingElement.tagName.getText()
  if (ts.isJsxSelfClosingElement(node)) return node.tagName.getText()
  return undefined
}

/**
 * Usually just the component written there, but a cell can also be `{feedColumn}`
 * — a variable the page assigns a different column to per state.
 */
function trackComponents(source: ts.SourceFile, cell: ts.JsxChild): string[] {
  const written = componentName(cell)
  if (written) return [written]
  if (!ts.isJsxExpression(cell) || !cell.expression) return []
  const held = cell.expression
  if (!ts.isIdentifier(held)) return []
  const names: string[] = []
  eachNode(source, (node) => {
    // The declaration and every later assignment to it.
    let assigned: ts.Expression | undefined
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === held.text
    ) {
      assigned = node.initializer
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left) &&
      node.left.text === held.text
    ) {
      assigned = node.right
    }
    if (!assigned) return
    const value = ts.isParenthesizedExpression(assigned)
      ? assigned.expression
      : assigned
    const name = componentName(value)
    if (name) names.push(name)
  })
  return names
}

/**
 * By identifier rather than by source text, so COLUMN_TITLE_GAP does not read as
 * a title by sharing its prefix.
 */
function wearsColumnTitle(className: ts.Node): boolean {
  let worn = false
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && node.text === 'COLUMN_TITLE') worn = true
    ts.forEachChild(node, visit)
  }
  visit(className)
  return worn
}

// `resolvedClasses` stops at the module boundary, so the constants this file is
// about are lent to it.
const LENT = new Map([
  ['COLUMN_TITLE_GAP', COLUMN_TITLE_GAP],
  ['TITLELESS_COLUMN_OFFSET', TITLELESS_COLUMN_OFFSET],
  ['FEED_EMPTY_PANEL', FEED_EMPTY_PANEL],
])

/** The name of the function a node is written inside. */
function enclosingFunction(node: ts.Node): string {
  const parentOf = (n: ts.Node): ts.Node | undefined => n.parent
  let current = parentOf(node)
  while (current) {
    if (ts.isFunctionDeclaration(current) && current.name) {
      return current.name.text
    }
    current = parentOf(current)
  }
  return ''
}
