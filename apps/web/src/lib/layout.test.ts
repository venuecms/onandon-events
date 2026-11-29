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

const WIDEST_ROW = 3

const COLUMNS = /grid-cols-|\[grid-template-columns:/

// No fallback: guessing a position for an unknown prefix would let `max-xl:grid-cols-4` pass.
const BREAKPOINTS = new Map([
  ['', 0],
  ['sm:', 640],
  ['md:', 768],
  ['lg:', 1024],
  ['xl:', 1280],
  ['2xl:', 1536],
])

/** Splits at the last colon outside brackets: `xl:[grid-template-columns:…]`. */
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

function columnLadder(classes: string): Array<{ from: number; cols: number }> {
  const steps: Array<{ from: number; cols: number }> = []
  for (const token of classes.split(/\s+/).filter(Boolean)) {
    const { prefix, utility: written } = splitVariants(token)
    // `!` either end is Tailwind's important modifier.
    const utility = written.replace(/^!/, '').replace(/!$/, '')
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

const CARDS = new Set(['EventCard', 'CardBody'])

function tagName(element: ts.JsxOpeningElement | ts.JsxSelfClosingElement) {
  return element.tagName.getText()
}

/** Opening tags only: a self-closing element's parent would also hold its siblings' cards. */
function holdsCard(element: ts.Node): element is ts.JsxOpeningElement {
  if (!ts.isJsxOpeningElement(element)) return false
  if (CARDS.has(tagName(element))) return false
  let found = false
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
    const ladder = columnLadder(EVENT_GRID)
    expect(ladder.at(-1)?.cols).toBe(WIDEST_ROW)
  })

  it('the venue feed grid waits for xl before going three across', () => {
    expect(columnLadder(VENUE_FEED_GRID)).toEqual([
      { from: 640, cols: 2 },
      { from: 1280, cols: WIDEST_ROW },
    ])
  })

  it('reads a ladder in any order, and refuses one it cannot place', () => {
    expect(columnLadder('grid xl:grid-cols-4 gap-5 sm:grid-cols-2')).toEqual([
      { from: 640, cols: 2 },
      { from: 1280, cols: 4 },
    ])
    expect(columnLadder('grid-cols-1 lg:grid-cols-3')).toEqual([
      { from: 0, cols: 1 },
      { from: 1024, cols: 3 },
    ])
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
    expect([...new Set(grids)]).toEqual(
      expect.arrayContaining([
        'components/event-sections.tsx',
        'components/skeletons.tsx',
      ]),
    )
  })
})

describe('DISCOVERY_RAIL_MEDIA', () => {
  it('extends the venue grid rather than restating it', () => {
    expect(LANDING_COLUMNS.startsWith(`${VENUE_COLUMNS} `)).toBe(true)
  })

  it('is the breakpoint the landing grid grows its third track at', () => {
    const third = LANDING_COLUMNS.split(/\s+/).find((token) =>
      /^(\w+:)?grid-cols-\[[^\]]*_[^\]]*_[^\]]*\]$/.test(token),
    )
    expect(third, LANDING_COLUMNS).toBeTruthy()
    expect(splitVariants(third as string).prefix).toBe('xl:')
  })

  it('is the breakpoint the rail itself is hidden below', () => {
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
    expect(readFileSync(resolve(SRC, 'styles.css'), 'utf8')).not.toContain(
      '--breakpoint-xl',
    )
  })
})

describe('the landing feed grid', () => {
  it('is narrower than the full-width one, and never wider', () => {
    const landing = Math.max(
      ...columnLadder(LANDING_FEED_GRID).map((s) => s.cols),
    )
    expect(landing).toBeLessThan(WIDEST_ROW)
    expect(landing).toBeGreaterThan(1)
  })
})

describe('the All Events columns', () => {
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
    expect(SEARCH_TAGS_ASIDE.match(/^hidden (\w+):block$/)?.[1]).toBe(
      splitVariants(gridToken(SEARCH_COLUMNS)).prefix.replace(':', ''),
    )
  })

  it('starts the feed track level with the cloud’s title', () => {
    expect(splitVariants(TITLELESS_COLUMN_OFFSET).prefix).toBe(
      splitVariants(gridToken(SEARCH_COLUMNS)).prefix,
    )
  })

  it('offers the offset to the track rather than wearing it', () => {
    const source = parse(resolve(SRC, 'routes', 'events.index.tsx'))
    const named: string[] = []
    const offered: string[] = []
    eachNode(source, (node) => {
      if (ts.isJsxAttribute(node) && node.name.getText() === 'titleless') {
        offered.push(node.getText())
      }
      if (!ts.isIdentifier(node)) return
      if (node.text !== 'TITLELESS_COLUMN_OFFSET') return
      if (ts.isImportSpecifier(node.parent)) return
      named.push(enclosingFunction(node))
    })
    expect(named).toEqual(['AllEvents'])
    expect(offered).toEqual(Array(4).fill('titleless={titleless}'))
  })

  it('spends it on both of the shapes that draw no heading at all', () => {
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
    expect(readFileSync(resolve(SRC, 'styles.css'), 'utf8')).not.toContain(
      `--breakpoint-${prefix}`,
    )
  })

  it('hands the skeleton the same row width the feed will land on', () => {
    const source = parse(resolve(SRC, 'routes', 'events.index.tsx'))
    const widths = new Set<string>()
    eachNode(source, (node) => {
      if (!ts.isJsxAttribute(node)) return
      if (node.name.getText() !== 'gridClassName') return
      if (enclosingFunction(node) !== 'AllEvents') return
      const value = node.initializer
      expect(value && ts.isJsxExpression(value), 'a literal row width').toBe(
        true,
      )
      widths.add((value as ts.JsxExpression).expression?.getText() ?? '')
    })
    expect(widths.size).toBe(1)
    expect([...widths][0]).toBeTruthy()
  })

  it('waits for xl before putting three cards in two thirds of the row', () => {
    expect(columnLadder(SEARCH_FEED_GRID)).toEqual([
      { from: 640, cols: 2 },
      { from: 1280, cols: WIDEST_ROW },
    ])
  })
})

describe('eventDetailCells', () => {
  it('opens both columns onto rows while the cap is on', () => {
    const cells = eventDetailCells(true)
    expect(cells.media).toBe('contents')
    expect(cells.narrow).toBe('contents')
    expect(cells.cover).toBe('lg:col-start-2 lg:row-start-1')
    expect(cells.prose).toContain('lg:col-start-1')
    expect(cells.prose).toContain('lg:row-start-1')
    expect(cells.facts).toBe('lg:col-start-2 lg:row-start-2')
    expect(cells.aside).toBe('lg:col-start-1 lg:row-start-2')
    expect(cells.prose).toContain('lg:self-stretch')
    expect(cells.prose).toContain('lg:relative')
    expect(EVENT_DETAIL_COLUMNS).toContain('items-start')
  })

  it('folds each column back into one stacked cell when the cap is off', () => {
    const cells = eventDetailCells(false)
    expect(cells.media).toBe(
      'flex flex-col gap-6 lg:col-start-2 lg:row-start-1',
    )
    expect(cells.narrow).toBe(
      'flex flex-col gap-6 lg:col-start-1 lg:row-start-1',
    )
    for (const cell of [cells.cover, cells.facts, cells.prose, cells.aside]) {
      expect(cell).toBe('')
    }
  })

  it('never leaves a block on a row its column has folded away', () => {
    const cells = eventDetailCells(false)
    expect(Object.values(cells).join(' ')).not.toContain('lg:row-start-2')
  })
})

describe('the landing columns’ top edge', () => {
  function spacingPx(): number {
    const require = createRequire(import.meta.url)
    const theme = readFileSync(require.resolve('tailwindcss/theme.css'), 'utf8')
    const step = theme.match(/--spacing:\s*([\d.]+)rem;/)?.[1]
    expect(step, 'tailwind no longer states --spacing in rem').toBeTruthy()
    return Number(step) * 16
  }

  function steps(utility: string): number {
    const count = splitVariants(utility).utility.match(/-(\d+(?:\.\d+)?)$/)
    expect(count, `${utility} is not a spacing utility`).toBeTruthy()
    return Number((count as RegExpMatchArray)[1])
  }

  function gaps(classes: string): string[] {
    return classes.split(/\s+/).filter((token) => /^gap-\d/.test(token))
  }

  it('leaves the same space under every column title', () => {
    const found: string[] = []
    const offenders: string[] = []
    for (const path of sourceFiles()) {
      if (!path.endsWith('.tsx')) continue
      const source = parse(path)
      eachNode(source, (node) => {
        if (!ts.isJsxOpeningElement(node)) return
        const title = classNameOf(node)
        if (!title || !wearsColumnTitle(title)) return
        const file = relative(SRC, path)
        // Not simply the parent: a title sharing a row is spaced by that row's `gap-x-*`.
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
    expect([...new Set(found)].sort()).toEqual(
      expect.arrayContaining([
        'components/activity-feed.tsx',
        'components/discovery-rail.tsx',
        'components/event-sections.tsx',
        'routes/events.$did.$rkey.tsx',
      ]),
    )
  })

  it('gives the skeleton titles the real ones’ gap and height', () => {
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
        if (spaced.has(owner)) return
        spaced.add(owner)
        if (!gaps(classes).includes(COLUMN_TITLE_GAP)) {
          offenders.push(`${owner} gap: ${gaps(classes).join(' ')}`)
        }
        return
      }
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
    expect([...spaced].sort()).toEqual([...TITLED_COLUMN_BARS].sort())
    expect([...measured].sort()).toEqual([...TITLED_COLUMN_BARS].sort())
  })

  it('drops a titleless column by exactly the title row it is missing', () => {
    const styles = readFileSync(resolve(SRC, 'styles.css'), 'utf8')
    const size = styles.match(/--text-lg:\s*(\d+)px;/)?.[1]
    expect(size, 'styles.css no longer sets --text-lg in px').toBeTruthy()
    // Unitless, so the line box is exactly the font size.
    expect(styles).toContain('--text-lg--line-height: 1;')
    const titleRow = Number(size) + steps(COLUMN_TITLE_GAP) * spacingPx()
    expect(steps(TITLELESS_COLUMN_OFFSET) * spacingPx()).toBe(titleRow)
  })

  it('drops it only where the columns stand side by side', () => {
    const grid = LANDING_COLUMNS.split(/\s+/).find((token) =>
      /^(\w+:)?grid$/.test(token),
    )
    expect(grid, LANDING_COLUMNS).toBeTruthy()
    expect(splitVariants(TITLELESS_COLUMN_OFFSET).prefix).toBe(
      splitVariants(grid as string).prefix,
    )
  })

  it('is worn by every empty panel the feed track can paint', () => {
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
    expect(VENUE_COLUMNS).toContain('lg:grid')
    expect(
      readFileSync(resolve(SRC, 'components', 'venue-news.tsx'), 'utf8'),
    ).toContain('COLUMN_TITLE')
  })

  it('names the components that actually sit in that track', () => {
    const source = parse(resolve(SRC, 'routes', 'index.tsx'))
    const grids: ts.JsxElement[] = []
    eachNode(source, (node) => {
      if (!ts.isJsxElement(node)) return
      if (classNameOf(node.openingElement)?.getText() === 'LANDING_COLUMNS') {
        grids.push(node)
      }
    })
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
    expect([...inTrack].sort()).toEqual(
      [...FEED_TRACK, 'FeedColumnSkeleton'].sort(),
    )
  })
})

const FEED_TRACK = new Set(['YourFeed', 'PublicFeedColumn'])

const TITLED_COLUMN_BARS = new Set([
  'Section',
  'ActivityColumnBars',
  'FollowSuggestionBars',
  'TopicCloudBars',
  'NewsColumnBars',
])

function componentName(node: ts.Node): string | undefined {
  if (ts.isJsxElement(node)) return node.openingElement.tagName.getText()
  if (ts.isJsxSelfClosingElement(node)) return node.tagName.getText()
  return undefined
}

/** A cell can also be `{feedColumn}`, a variable assigned a different column per state. */
function trackComponents(source: ts.SourceFile, cell: ts.JsxChild): string[] {
  const written = componentName(cell)
  if (written) return [written]
  if (!ts.isJsxExpression(cell) || !cell.expression) return []
  const held = cell.expression
  if (!ts.isIdentifier(held)) return []
  const names: string[] = []
  eachNode(source, (node) => {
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

/** By identifier, so COLUMN_TITLE_GAP doesn't match by sharing its prefix. */
function wearsColumnTitle(className: ts.Node): boolean {
  let worn = false
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && node.text === 'COLUMN_TITLE') worn = true
    ts.forEachChild(node, visit)
  }
  visit(className)
  return worn
}

// `resolvedClasses` stops at the module boundary, so these are lent to it.
const LENT = new Map([
  ['COLUMN_TITLE_GAP', COLUMN_TITLE_GAP],
  ['TITLELESS_COLUMN_OFFSET', TITLELESS_COLUMN_OFFSET],
  ['FEED_EMPTY_PANEL', FEED_EMPTY_PANEL],
])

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
