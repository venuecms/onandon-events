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

// How wide a row of event cards gets is a product decision, not a detail of
// whichever component renders the grid: scazan asked for three across rather
// than four (VEN-1018), because the row width is the only thing that decides
// a card's size — inside the root's 1400px container four tracks are 323px
// wide and three are 437px. The number is only ever visible as a Tailwind
// class, so this file is what records it.
const WIDEST_ROW = 3

// Every way a class can set how many columns a grid has: the utility, and
// the arbitrary property that writes the CSS out longhand.
const COLUMNS = /grid-cols-|\[grid-template-columns:/

// Where each variant starts applying, in CSS pixels, so the ladder can be
// read in order. Deliberately a lookup with no fallback: a prefix that isn't
// here (`max-lg:`, `dark:`, a stacked `xl:portrait:`) means the ladder can no
// longer be read by sorting min-widths, and silently guessing a position for
// it is how a `max-xl:grid-cols-4` would sit in the class string with every
// assertion still green. `columnLadder` throws on one instead.
const BREAKPOINTS = new Map([
  ['', 0],
  ['sm:', 640],
  ['md:', 768],
  ['lg:', 1024],
  ['xl:', 1280],
  ['2xl:', 1536],
])

/**
 * A class split into its variant prefix and the utility itself, at the last
 * colon that isn't inside brackets — `xl:[grid-template-columns:repeat(4,…)]`
 * carries a colon in its own value, and cutting at that one would leave the
 * whole arbitrary property looking like an unprefixed utility.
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
 * Every column count the class string steps through, smallest viewport
 * first. Read per whitespace-delimited class and split at the last variant
 * colon rather than matched with a prefix pattern: `min-[1700px]:grid-cols-4`
 * and `xl:dark:grid-cols-4` are both four columns on a wide screen, and a
 * `(?:\w+:)?` prefix sees neither.
 *
 * Anything that sets a column count and can't be placed is thrown on, never
 * skipped. A class the ladder silently ignores is four columns again with
 * every assertion below still green — `xl:grid-cols-4!`,
 * `xl:grid-cols-[repeat(4,minmax(0,1fr))]` and the same track list written
 * as `xl:[grid-template-columns:…]` are the ones that do it.
 */
function columnLadder(classes: string): Array<{ from: number; cols: number }> {
  const steps: Array<{ from: number; cols: number }> = []
  for (const token of classes.split(/\s+/).filter(Boolean)) {
    const { prefix, utility: written } = splitVariants(token)
    // `!` either end is Tailwind's important modifier, v4's and v3's — it
    // changes the cascade, not the column count.
    const utility = written.replace(/^!/, '').replace(/!$/, '')
    // The property as well as the utility: an arbitrary
    // `[grid-template-columns:…]` sets the same thing by another name, and a
    // gate that only knew `grid-cols-` would walk past four columns.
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

// What a card is called where it is rendered. A grid of these is a row of
// events; any other grid is somebody else's layout.
const CARDS = new Set(['EventCard', 'CardBody'])

function tagName(element: ts.JsxOpeningElement | ts.JsxSelfClosingElement) {
  return element.tagName.getText()
}

/**
 * Whether a card is rendered anywhere beneath this element.
 *
 * Opening tags only. A self-closing element has no children at all, and its
 * `parent` is whatever contains it — walking that would hand it every card
 * its *siblings* render, so `<CalendarStrip className="grid grid-cols-7" />`
 * standing next to a card list would read as a grid of events.
 */
function holdsCard(element: ts.Node): element is ts.JsxOpeningElement {
  if (!ts.isJsxOpeningElement(element)) return false
  if (CARDS.has(tagName(element))) return false
  let found = false
  // From the JsxElement, so the children are in the walk — an opening tag's
  // own subtree is just its attributes.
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
    // exceeds three and still leaves a desktop with two. The last step of
    // the ladder is what a desktop actually gets.
    const ladder = columnLadder(EVENT_GRID)
    expect(ladder.at(-1)?.cols).toBe(WIDEST_ROW)
  })

  it('the venue feed grid waits for xl before going three across', () => {
    // VENUE_FEED_GRID is EVENT_GRID's answer for the venue page's narrowed
    // track (VEN-1075): the same three-across ceiling, reached at xl rather
    // than lg because 340px of the row belongs to the News rail — at lg the
    // track is ~612px, three cards at ~190px, narrower than the four-across
    // VEN-1018 rejected. The exact ladder, not just the cap: EVENT_GRID
    // satisfies a cap-only check, so a cap-only check can't see the one
    // decision this constant encodes.
    expect(columnLadder(VENUE_FEED_GRID)).toEqual([
      { from: 640, cols: 2 },
      { from: 1280, cols: WIDEST_ROW },
    ])
  })

  it('reads a ladder in any order, and refuses one it cannot place', () => {
    // The guards above are only worth what the parse is, and the parse is
    // the half a reviewer can't see by reading the class string.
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
    // An important modifier is still a column count, so it is read rather
    // than refused — and then the cap above is what catches it.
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
    // EVENT_GRID exists because two copies of a grid class drift: a card
    // list writing its own `grid-cols-*` would keep the old width while this
    // one moved, and nothing about editing the constant would say so. The
    // existing skeletons are already held to the constant itself
    // (src/components/skeletons.test.tsx); this is about a *new* list.
    //
    // Scoped to the elements that actually hold cards, not to the modules
    // that mention them: a form's two-column layout or a seven-column
    // calendar is not a row of events, and a file-wide ban would fail one of
    // those for a reason its author can do nothing with. An element counts
    // if a card is somewhere beneath it, which is what a grid of cards looks
    // like through the parser whether the children are written out or mapped.
    //
    // Any ancestor of a card, not only the row itself: a column count on the
    // frame around the feed decides how wide the tracks inside it are just
    // as surely (LANDING_COLUMNS is one). Those live in #/lib/layout too, so
    // a new frame written inline here is told where it belongs rather than
    // failing for nothing.
    //
    // Classes are resolved through a local `const`, so a competing width
    // parked in a variable reads the same as one written inline. An imported
    // constant deliberately resolves to nothing: layout.ts is the blessed
    // source, and lending its values here would report its own users.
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
    // And that it found the grids at all. A scan keyed on component names
    // passes vacuously the day the card is renamed — which is exactly the
    // kind of day someone also moves a column count.
    expect([...new Set(grids)]).toEqual(
      expect.arrayContaining([
        'components/event-sections.tsx',
        'components/skeletons.tsx',
      ]),
    )
  })
})

// VEN-1032: the discovery rail is a third track that only exists from xl, and
// a component has to *fetch* for it — so the breakpoint is written twice, in
// a class and in a media query, with nothing at runtime able to compare them.
// These are what compare them. Same arrangement, and the same hazard, as
// ACTIVITY_COLUMN_MEDIA (src/lib/activity/column.test.ts).
describe('DISCOVERY_RAIL_MEDIA', () => {
  it('extends the venue grid rather than restating it', () => {
    // LANDING_COLUMNS is VENUE_COLUMNS plus the xl discovery-rail track, and
    // two guards quietly depend on the literal-prefix relationship: the
    // skeleton census's not-toContain(LANDING_COLUMNS) only means "the venue
    // skeleton never grows the third track" while the prefix holds, and a
    // venue-page tweak to VENUE_COLUMNS deliberately reflows the landing and
    // related-events grids with it. Pinned here so decoupling them is a
    // decision, not a drift.
    expect(LANDING_COLUMNS.startsWith(`${VENUE_COLUMNS} `)).toBe(true)
  })

  it('is the breakpoint the landing grid grows its third track at', () => {
    // The grid is the authority: a rail painted at a width the grid has no
    // column for lands under the feed as a full-width block, and a gate that
    // opened earlier than the grid would fetch for it there.
    const third = LANDING_COLUMNS.split(/\s+/).find((token) =>
      /^(\w+:)?grid-cols-\[[^\]]*_[^\]]*_[^\]]*\]$/.test(token),
    )
    expect(third, LANDING_COLUMNS).toBeTruthy()
    expect(splitVariants(third as string).prefix).toBe('xl:')
  })

  it('is the breakpoint the rail itself is hidden below', () => {
    // The class moved into DISCOVERY_RAIL_ASIDE with VEN-1076, because the
    // For You skeleton reserves the rail's track and has to hide it at the
    // same width — so the breakpoint is read off the constant, and the rail
    // is held to wearing it rather than a copy of its own.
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
    // Only true while styles.css leaves `xl` alone; an override there would
    // make the check above compare against a width the app no longer uses.
    expect(readFileSync(resolve(SRC, 'styles.css'), 'utf8')).not.toContain(
      '--breakpoint-xl',
    )
  })
})

// The landing feed's grid is a second row width, and the thing worth holding
// is why: it is narrower than EVENT_GRID because it sits in one track of the
// three-column page, not because anyone changed their mind about how wide a
// row should be (VEN-1018 is still the answer for every full-width feed).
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

describe('eventDetailCells', () => {
  // The body grid has two shapes (VEN-1046): the plain two-column body,
  // and the capped split where each column opens out onto two rows.

  it('opens both columns onto rows while the cap is on', () => {
    const cells = eventDetailCells(true)
    // `contents`, so the blocks inside become grid items of their own.
    expect(cells.media).toBe('contents')
    expect(cells.narrow).toBe('contents')
    // The cover and the description share the first row — the cover alone
    // in flow there, which is the whole of the cap — and the facts and the
    // lineup take the second.
    expect(cells.cover).toBe('lg:col-start-2 lg:row-start-1')
    expect(cells.prose).toContain('lg:col-start-1')
    expect(cells.prose).toContain('lg:row-start-1')
    expect(cells.facts).toBe('lg:col-start-2 lg:row-start-2')
    expect(cells.aside).toBe('lg:col-start-1 lg:row-start-2')
    // Stretched to the row the cover sized, and positioned, so the prose
    // inside can be laid out against it (EventDescription).
    expect(cells.prose).toContain('lg:self-stretch')
    expect(cells.prose).toContain('lg:relative')
    expect(EVENT_DETAIL_COLUMNS).toContain('items-start')
  })

  it('folds each column back into one stacked cell when the cap is off', () => {
    // Expanded, no description, or a cover that reserves no height: the
    // prose now runs its full height and grows the first row, so anything
    // still pinned to the second would be pushed down the page to clear
    // it — the facts stranded below a blank column, the lineup below a
    // short description. Every block sits directly under its own
    // predecessor instead.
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
    // The failure both shapes exist to avoid: a cell addressing the second
    // row while its column is a single stacked cell on the first.
    const cells = eventDetailCells(false)
    expect(Object.values(cells).join(' ')).not.toContain('lg:row-start-2')
  })
})

// VEN-1099: the landing page's three columns are read against each other, so
// where each one's first panel starts is a property of the page rather than of
// whichever component drew it. Two things decide it — the gap under the title,
// and whether the column has a title at all — and nothing at runtime compares
// the columns. These are what compare them.
describe('the landing columns’ top edge', () => {
  // Tailwind's spacing step, in CSS pixels at a 16px root. Read from the
  // package rather than written down: `gap-4` means four of these, and the
  // arithmetic below is in pixels because the title's size is.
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
    // A heading set in COLUMN_TITLE is a column title wherever it is written —
    // the two asides, the venue page's News rail, and the day sections inside
    // the feed, which are the feed column's own version of one. The flex
    // column it sits in is what spaces it from the panel below, and that is
    // the number the columns have to agree on.
    //
    // Checked by value, not by whether the constant was imported: a literal
    // `gap-4` lines up today and is exactly what would be left behind the day
    // COLUMN_TITLE_GAP moves, which is the drift worth catching.
    const found: string[] = []
    const offenders: string[] = []
    for (const path of sourceFiles()) {
      if (!path.endsWith('.tsx')) continue
      const source = parse(path)
      eachNode(source, (node) => {
        if (!ts.isJsxOpeningElement(node)) return
        const title = classNameOf(node)
        // `COLUMN_TITLE` bare or composed — `cn(COLUMN_TITLE, 'wrap-anywhere')`
        // on the event page's "More events from" is as much a column title as
        // the plain ones, and matching only the bare identifier exempted it.
        if (!title || !wearsColumnTitle(title)) return
        const file = relative(SRC, path)
        // The nearest enclosing flex column that sets a gap. Not simply the
        // parent: a title can share a row with something trailing it (the
        // feed's calendar button), and that row's own `gap-x-4` spaces the two
        // horizontally rather than spacing the title from the panel.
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
    // And that the scan reached the titles at all — a walk keyed on the
    // constant's name passes vacuously the day someone renames it.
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
    // Each of these bars is the silhouette of one of the headings above, and a
    // skeleton that reserves the wrong row is the same misalignment arriving a
    // moment earlier: the panel under it steps the instant the content lands,
    // and at lg+ it sits off the columns beside it until then. Both halves of
    // the row are checked, because each has drifted once — TopicCloudBars kept
    // `gap-3` when TopicCloud moved to COLUMN_TITLE_GAP, and Section still
    // reserved `h-9 sm:h-12` from when the day headings were `text-4xl/5xl`.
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
        // The outermost one only — the first in source order. The rows inside
        // a panel space its own contents and have nothing to do with where the
        // panel starts.
        if (spaced.has(owner)) return
        spaced.add(owner)
        if (!gaps(classes).includes(COLUMN_TITLE_GAP)) {
          offenders.push(`${owner} gap: ${gaps(classes).join(' ')}`)
        }
        return
      }
      // The heading bar is the first one in the component — the chips in
      // TopicCloudBars are bars too, and take their height from the chip class
      // rather than stating one.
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
    // The whole of why `lg:mt-10` is 10 and not a number that looked right.
    const styles = readFileSync(resolve(SRC, 'styles.css'), 'utf8')
    const size = styles.match(/--text-lg:\s*(\d+)px;/)?.[1]
    expect(size, 'styles.css no longer sets --text-lg in px').toBeTruthy()
    // Unitless, so the line box is the font size exactly. A `--text-lg--line-height`
    // of `1.5` or `32px` would make the title row taller than the text and the
    // offset below short by the difference.
    expect(styles).toContain('--text-lg--line-height: 1;')
    const titleRow = Number(size) + steps(COLUMN_TITLE_GAP) * spacingPx()
    expect(steps(TITLELESS_COLUMN_OFFSET) * spacingPx()).toBe(titleRow)
  })

  it('drops it only where the columns stand side by side', () => {
    // Below the width LANDING_COLUMNS becomes a grid at, the three columns are
    // a stack: nothing is beside the panel to line it up with, and the offset
    // would be a 40px hole above an empty state on a phone.
    const grid = LANDING_COLUMNS.split(/\s+/).find((token) =>
      /^(\w+:)?grid$/.test(token),
    )
    expect(grid, LANDING_COLUMNS).toBeTruthy()
    expect(splitVariants(TITLELESS_COLUMN_OFFSET).prefix).toBe(
      splitVariants(grid as string).prefix,
    )
  })

  it('is worn by every empty panel the feed track can paint', () => {
    // The offset belongs to the position, not to one branch of one component:
    // YourFeed has four empty states and PublicFeedColumn a fifth, all of them
    // the same dashed box in the same track, and a sixth copied from one of the
    // others is how the alignment would quietly come apart again.
    //
    // By component, because the same box is also what the route's error
    // boundary paints — and that one replaces the whole page, columns and all,
    // so there is nothing beside it to line up with.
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
    // The same track on the other page that has one: VENUE_COLUMNS puts the feed
    // in the first cell and the News rail in the second, and the rail carries a
    // COLUMN_TITLE — so "no events from this venue" rode the same 40px high as
    // the landing page's box. Separate from the walk above because the offset is
    // a property of the track rather than of the landing route, and a guard that
    // only ever reads index.tsx is how this one survived VEN-1099.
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
    // And that the rail beside it really is the titled column this lines up
    // with, rather than a second titleless one the offset would push off.
    expect(VENUE_COLUMNS).toContain('lg:grid')
    expect(
      readFileSync(resolve(SRC, 'components', 'venue-news.tsx'), 'utf8'),
    ).toContain('COLUMN_TITLE')
  })

  it('names the components that actually sit in that track', () => {
    // The allowlist above is only as good as this: whatever the page puts in the
    // grid's first cell is in the feed track, and one arriving there unknown to
    // FEED_TRACK would be skipped by the walk above — green suite, 40px back.
    //
    // Read off the grids rather than off the `feedColumn` variable: the page
    // builds two of them, and SignedOutLanding renders PublicFeedColumn into the
    // cell directly instead of through that variable, so a guard that only knew
    // the assignment form could not see the signed-out page's track at all.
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
    // The skeleton is in the track too, and is the one thing there that paints no
    // empty panel of its own — it stands in for the column before it has decided
    // which state it is in.
    expect([...inTrack].sort()).toEqual(
      [...FEED_TRACK, 'FeedColumnSkeleton'].sort(),
    )
  })
})

// The components the landing grid puts in its feed track — the one column with
// no title row of its own.
const FEED_TRACK = new Set(['YourFeed', 'PublicFeedColumn'])

// The skeleton components that stand in for a column with a title: a heading bar
// over a panel, in the shape of one of the real titled columns.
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
 * Every component that can end up in a grid cell. Usually just the one written
 * there, but a cell can also be `{feedColumn}` — a variable the page assigns a
 * different column to per state, and all of those are in the track.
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
 * Whether a `className` expression puts COLUMN_TITLE on the element — written
 * bare or composed through `cn`. By identifier rather than by source text, so
 * COLUMN_TITLE_GAP does not read as a title by sharing its prefix.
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

// The layout constants a component may wear through an import. `resolvedClasses`
// follows identifiers to a declaration in the same file and deliberately stops
// at the module boundary, so the ones this file is about are lent to it.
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
