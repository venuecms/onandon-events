import { readFileSync, readdirSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import {
  grainAmplitude,
  grainNeighbourCorrelation,
  grainStrokeField,
  grainTile,
} from '../../scripts/grain-render.ts'
import {
  EXTERNAL_LINK_CLASS,
  EXTERNAL_LINK_GLYPH_CLASS,
  EXTERNAL_LINK_ICON_CLASS,
  TAG_CHIP_CLASSES,
  VENUE_ACCENT_CLASSES,
} from '#/lib/display'
import { COLUMN_TITLE, EVENT_CARD_SURFACE } from '#/lib/layout'
import {
  SRC,
  classNameOf,
  eachNode,
  enclosingElements,
  owningElement,
  parse,
  parseText,
  resolvedClasses,
  sourceFiles,
} from '#/test/source-scan'
import type { Element } from '#/test/source-scan'
import {
  composite,
  contrast,
  cssToken,
  cssTokenNames,
  cssTokenSource,
  grainMask,
  luminance,
  ruleOpacity,
  stylesSource,
} from '#/test/theme'

const PUBLIC = resolve(__dirname, '../../public')

const SURFACES = ['background', 'card', 'muted', 'popover'] as const

// Captured whole and split: an optional group is typed string but can be undefined.
const FONT_WEIGHT = /font-weight:\s*([\d\s]+);/g

function weightRange(declared: string): [number, number] {
  const steps = declared.trim().split(/\s+/).map(Number)
  return [steps[0], steps[steps.length - 1]]
}

function chipColors(entry: string): { bg: string; fg: string } {
  const bg = entry.match(/bg-\[(#[0-9a-f]{6})\]/)?.[1]
  const fg = entry.match(/text-\[(#[0-9a-f]{6})\]/)?.[1]
  if (!bg || !fg) throw new Error(`chip class is not a bg/text pair: ${entry}`)
  return { bg, fg }
}

describe('the Riso-Style theme', () => {
  it('is a light theme, with the ink and the paper the right way round', () => {
    expect(luminance(cssToken('background'))).toBeGreaterThan(0.8)
    expect(luminance(cssToken('foreground'))).toBeLessThan(0.05)
  })

  it('keeps body text and muted text readable on the paper', () => {
    const paper = cssToken('background')
    expect(contrast(cssToken('foreground'), paper)).toBeGreaterThanOrEqual(4.5)
    for (const surface of SURFACES) {
      expect(
        contrast(cssToken('muted-foreground'), cssToken(surface)),
        `muted-foreground on --${surface}`,
      ).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast(cssToken('foreground'), cssToken('card'))).toBeGreaterThan(
      4.5,
    )
    expect(contrast(cssToken('card'), paper)).toBeLessThan(1.3)
    expect(cssToken('card')).not.toBe(paper)
  })

  it('gives the event card an edge its fill cannot provide', () => {
    expect(EVENT_CARD_SURFACE).toMatch(/\bborder\b/)
  })

  it('keeps the graphical accents visible as marks, in both modes', () => {
    for (const token of ['verified', 'highlight'] as const) {
      expect(
        cssToken(token, 'dark'),
        `--${token} needs its own .dark value`,
      ).not.toBe(cssToken(token, 'light'))
      expect(stylesSource(), `--color-${token} in @theme`).toContain(
        `--color-${token}: var(--${token})`,
      )
      for (const mode of ['light', 'dark'] as const) {
        for (const surface of SURFACES) {
          expect(
            contrast(cssToken(token, mode), cssToken(surface, mode)),
            `${token} on --${surface} (${mode})`,
          ).toBeGreaterThanOrEqual(3)
        }
      }
    }
    expect(
      contrast(cssToken('background'), cssToken('verified')),
      'the check against its own disc',
    ).toBeGreaterThanOrEqual(3)
  })

  it('sends every link arrow through the highlight, not the ink', () => {
    const KNOWN = new Map([
      ['EXTERNAL_LINK_CLASS', EXTERNAL_LINK_CLASS],
      ['EXTERNAL_LINK_GLYPH_CLASS', EXTERNAL_LINK_GLYPH_CLASS],
      ['EXTERNAL_LINK_ICON_CLASS', EXTERNAL_LINK_ICON_CLASS],
    ])
    const HIGHLIGHTED = /(?:^|\s)text-highlight(?:\s|$)/
    const inHighlight = (source: ts.SourceFile, element?: Element) => {
      const className = element && classNameOf(element)
      return (
        !!className &&
        resolvedClasses(source, className, KNOWN).some((value) =>
          HIGHLIGHTED.test(value),
        )
      )
    }
    const jsxElement = (node: ts.Node): Element | null =>
      ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)
        ? node
        : null
    const inkArrows = (source: ts.SourceFile, where: string) => {
      let arrows = 0
      const offenders: string[] = []
      eachNode(source, (node) => {
        const element = jsxElement(node)
        const tag = element?.tagName.getText()
        if (
          element &&
          tag === 'ExternalLink' &&
          enclosingElements(element).some((enclosing) => {
            const className = classNameOf(enclosing)
            return (
              !!className &&
              resolvedClasses(source, className, KNOWN).includes(
                EXTERNAL_LINK_CLASS,
              )
            )
          })
        ) {
          arrows++
          if (!inHighlight(source, element)) offenders.push(`${where}: ↗`)
        }
        if (element && tag === 'ArrowDownRight') {
          arrows++
          if (!inHighlight(source, element)) offenders.push(`${where}: ↘`)
        }
        if (ts.isJsxText(node) && node.text.trim() === '↘') {
          arrows++
          if (!inHighlight(source, owningElement(node)))
            offenders.push(`${where}: ↘`)
        }
      })
      return { arrows, offenders }
    }
    expect(
      inkArrows(
        parseText(
          '<a className={EXTERNAL_LINK_CLASS}><ExternalLink className="size-4 shrink-0" /></a>',
        ),
        'fixture',
      ).offenders,
    ).toEqual(['fixture: ↗'])
    expect(
      inkArrows(parseText('<span aria-hidden>↘</span>'), 'fixture').offenders,
    ).toEqual(['fixture: ↘'])
    expect(
      inkArrows(
        parseText('<ArrowDownRight className="size-[1em]" />'),
        'fixture',
      ).offenders,
    ).toEqual(['fixture: ↘'])
    expect(
      inkArrows(
        parseText(
          '<Link className="text-sm text-muted-foreground"><ExternalLink className={EXTERNAL_LINK_GLYPH_CLASS} /></Link>',
        ),
        'fixture',
      ),
    ).toEqual({ arrows: 0, offenders: [] })

    let arrows = 0
    const offenders: string[] = []
    for (const file of sourceFiles()) {
      const found = inkArrows(parse(file), relative(SRC, file))
      arrows += found.arrows
      offenders.push(...found.offenders)
    }
    expect(offenders).toEqual([])
    expect(arrows).toBeGreaterThanOrEqual(3)
  })

  it('prints every tag chip legibly, in both directions', () => {
    for (const entry of TAG_CHIP_CLASSES) {
      const { bg, fg } = chipColors(entry)
      expect(contrast(fg, bg), `${entry} label`).toBeGreaterThanOrEqual(4.5)
      expect(
        contrast(bg, cssToken('background')),
        `${entry} on paper`,
      ).toBeGreaterThanOrEqual(3)
    }
  })

  it('uses venue accents dark enough to be read as text on paper', () => {
    for (const entry of VENUE_ACCENT_CLASSES) {
      const hex = entry.match(/text-\[(#[0-9a-f]{6})\]/)?.[1]
      expect(hex, entry).toBeTruthy()
      expect(
        contrast(hex as string, cssToken('background')),
        entry,
      ).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('keeps the chip palette distinct enough to tell tags apart', () => {
    const inks = TAG_CHIP_CLASSES.map((entry) => chipColors(entry).bg)
    expect(new Set(inks).size).toBe(inks.length)
  })

  it('squares every step of the radius ladder', () => {
    const css = stylesSource()
    for (const step of ['sm', 'md', 'lg', 'xl', '2xl']) {
      const value = css.match(new RegExp(`--radius-${step}:\\s*([^;]+);`))?.[1]
      expect(value, `--radius-${step} is not pinned`).toBeDefined()
      expect(Number.parseFloat(value as string), `--radius-${step}`).toBe(0)
    }
    expect(css.match(/--radius-chip:\s*([^;]+);/)?.[1]?.trim()).toBe('4px')
  })
})

type GrainLayer = { classes: string; opacity: number; overPhoto: boolean }

/**
 * Shipped sources, comments stripped. `src/test/theme.ts` is excluded: it names
 * the utility twice.
 */
const COMPONENT_SOURCES: string[] = readdirSync(resolve(__dirname, '..'), {
  recursive: true,
  encoding: 'utf8',
})
  .filter(
    (entry) =>
      /\.tsx?$/.test(entry) &&
      !/\.test\.tsx?$/.test(entry) &&
      !entry.startsWith('test/'),
  )
  .map((entry) =>
    readFileSync(resolve(__dirname, '..', entry), 'utf8')
      // Line comments only at line start, so a `https://` in a string survives.
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, ''),
  )

/** Two patterns, not an alternation, which leaves an unmatched group undefined. */
const CLASS_ATTRIBUTE = [
  /className="([^"]*)"/g,
  /className=\{cn\(([\s\S]*?)\)\}/g,
]

const GRAIN_LAYERS: GrainLayer[] = COMPONENT_SOURCES.flatMap((source) =>
  CLASS_ATTRIBUTE.flatMap((pattern) =>
    [...source.matchAll(pattern)].map((match) => match[1]),
  ),
)
  .filter((classes) => /\briso-grain\b/.test(classes))
  .map((classes) => {
    const opacity = classes.match(/\bopacity-(\d+)\b/)?.[1]
    if (!opacity) {
      throw new Error(`a riso-grain layer has no opacity: ${classes}`)
    }
    return {
      classes,
      opacity: Number(opacity) / 100,
      overPhoto: /\bCOVER_PRINT\b/.test(classes),
    }
  })

/** Grain opacities a panel prints under its own text, as fractions. */
const PANEL_GRAIN: number[] = GRAIN_LAYERS.filter(
  (layer) => !layer.overPhoto,
).map((layer) => layer.opacity)

describe('the riso grain', () => {
  const tile = grainAmplitude(grainMask())
  const PAGE = ruleOpacity('body::before')

  it('accounts for every grain layer the app mounts', () => {
    const mentions = COMPONENT_SOURCES.reduce(
      (total, source) => total + (source.match(/\briso-grain\b/g)?.length ?? 0),
      0,
    )
    expect(GRAIN_LAYERS, 'riso-grain layers parsed').toHaveLength(mentions)

    const applied = stylesSource().match(/@apply riso-grain\b/g) ?? []
    expect(
      applied,
      'riso-grain layers applied from the stylesheet',
    ).toHaveLength(1)
    expect(
      stylesSource().match(/body::before \{([\s\S]*?)\n\}/)?.[1],
      'the one applied layer is the page layer the guard models',
    ).toContain('@apply riso-grain')

    expect(mentions, 'riso-grain layers in src/').toBe(4)
    expect(GRAIN_LAYERS.filter((l) => l.overPhoto)).toHaveLength(1)
    expect(PANEL_GRAIN, 'panel riso-grain layers').toHaveLength(3)
    for (const opacity of PANEL_GRAIN) {
      expect(opacity).toBeGreaterThan(0)
      expect(opacity).toBeLessThan(1)
    }
  })

  const level = (hex: string): number => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    return 0.299 * r + 0.587 * g + 0.114 * b
  }
  const INK_RANGE = level(cssToken('paper')) - level(cssToken('ink-default'))

  it('lays down the speckle the design prints, and no more', () => {
    const spread = INK_RANGE * PAGE * tile.deviation
    expect(spread, 'levels of grain on the paper').toBeGreaterThan(3)
    expect(spread, 'levels of grain on the paper').toBeLessThan(6)
  })

  it('spends its opacity on speckle rather than on dimming the paper', () => {
    expect(tile.deviation / tile.mean, 'speckle against veil').toBeGreaterThan(
      0.5,
    )
    const veil = INK_RANGE * PAGE * tile.mean
    expect(veil, 'levels of brightness lost to the grain').toBeLessThan(12)
  })

  it('prints the grain in the default ink, which the picker cannot tint', () => {
    const utility = stylesSource().match(/@utility riso-grain \{([\s\S]*?)\n\}/)
    expect(utility?.[1]).toContain('mask-image:')
    expect(utility?.[1]).toMatch(/background-color:[^;]*var\(--ink-default\)/)
    expect(
      utility?.[1],
      'the grain must not follow the chosen ink',
    ).not.toMatch(/background-color:[^;]*var\(--foreground\)/)

    const picker = stylesSource().match(/:root\[data-ink\] \{([\s\S]*?)\n\}/)
    expect(picker?.[1], 'the chosen-ink block').toBeDefined()
    expect(picker?.[1]).not.toContain('--ink-default:')

    expect(cssToken('ink-default', 'light')).not.toBe(
      cssToken('ink-default', 'dark'),
    )

    expect(grainMask()).toMatch(
      /values='0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0'/,
    )
  })

  it('prints a continuous tooth rather than a dither of hard specks', () => {
    const { pixels, width, height } = grainTile(grainMask())
    let partial = 0
    let bare = 0
    for (let i = 0; i < width * height; i++) {
      const alpha = pixels[i * 4 + 3] / 255
      if (alpha <= 0.02) bare++
      else if (alpha < 0.98) partial++
    }
    expect(
      partial / (width * height),
      'pixels carrying some ink but not solid ink',
    ).toBeGreaterThan(0.75)
    expect(bare / (width * height), 'pixels left as bare paper').toBeLessThan(
      0.25,
    )
  })

  it('keeps the specks the size of a speck', () => {
    expect(
      grainNeighbourCorrelation(grainTile(grainMask())),
      'how much one pixel of grain predicts the next',
    ).toBeLessThan(0.25)
  })

  it('paints the tile at the size it was rasterised for', () => {
    const utility = stylesSource().match(
      /@utility riso-grain \{([\s\S]*?)\n\}/,
    )?.[1]
    const painted = utility?.match(/mask-size:\s*([\d.]+)px\s+([\d.]+)px;/)
    expect(painted, 'riso-grain paints its tile at a pixel size').toBeTruthy()

    const svg = grainMask()
    const declared = (axis: string): string =>
      svg.match(new RegExp(`<svg[^>]*\\b${axis}='(\\d+)'`))?.[1] ?? ''
    expect(painted?.[1], 'mask width against the tile').toBe(declared('width'))
    expect(painted?.[2], 'mask height against the tile').toBe(
      declared('height'),
    )
  })

  it('leaves body text clearing AA through the veil it prints over', () => {
    const tilePixels = grainTile(grainMask())
    const page = { opacity: PAGE, offset: [0, 0] as [number, number] }
    const pageField = grainStrokeField(tilePixels, [page], 3)

    const panelFields = (
      [
        [0, 0],
        [1, 0],
        [2, 2],
        [19, 41],
        [61, 37],
        [131, 59],
      ] as [number, number][]
    ).map((offset) =>
      grainStrokeField(
        tilePixels,
        [page, { opacity: Math.max(...PANEL_GRAIN), offset }],
        3,
      ),
    )

    const atAlignment = (
      ink: string,
      text: string,
      surface: string,
      surfaceField: Float64Array,
    ): number => {
      const ratios = new Float64Array(pageField.length)
      for (let i = 0; i < pageField.length; i++) {
        ratios[i] = contrast(
          composite(ink, pageField[i], text),
          composite(ink, surfaceField[i], surface),
        )
      }
      ratios.sort()
      return ratios[Math.floor(0.05 * (ratios.length - 1))]
    }

    const rendered = (
      ink: string,
      text: string,
      surface: string,
      fields: Float64Array[],
    ): number =>
      Math.min(...fields.map((f) => atAlignment(ink, text, surface, f)))

    for (const mode of ['light', 'dark'] as const) {
      const ink = cssToken('ink-default', mode)
      for (const surface of SURFACES) {
        const fields = surface === 'background' ? [pageField] : panelFields
        expect(
          rendered(
            ink,
            cssToken('muted-foreground', mode),
            cssToken(surface, mode),
            fields,
          ),
          `${mode} muted-foreground on --${surface}, as rendered`,
        ).toBeGreaterThanOrEqual(4.5)
        expect(
          rendered(
            ink,
            cssToken('foreground', mode),
            cssToken(surface, mode),
            fields,
          ),
          `${mode} foreground on --${surface}, as rendered`,
        ).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('covers the whole page, over everything and under no clicks', () => {
    const css = stylesSource()
    const rule = css.match(/body::before \{([\s\S]*?)\n\}/)?.[1]
    expect(rule, 'the site-wide grain layer').toBeDefined()
    expect(rule).toContain('position: fixed')
    expect(rule).toContain('pointer-events: none')
    expect(rule).toContain('@apply riso-grain')
    expect(rule).toContain('inset: 0')
    expect(css).toMatch(/@media print \{\s*body::before \{\s*display: none;/)
  })
})

describe('the theme greys', () => {
  const ANCHORS = new Set([
    'paper',
    'paper-raised',
    'ink-default',
    'verified',
    'highlight',
    'destructive',
    'destructive-foreground',
    'chart-1',
    'chart-2',
    'chart-3',
    'chart-4',
    'chart-5',
    'print-paper',
  ])

  for (const mode of ['light', 'dark'] as const) {
    it(`derives every ${mode} grey from the foreground`, () => {
      for (const name of cssTokenNames(mode)) {
        if (ANCHORS.has(name)) continue
        const source = cssTokenSource(name, mode)
        expect(
          source,
          `--${name} states a colour instead of deriving one`,
        ).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(/i)
        expect(source, `--${name}`).toMatch(/^(color-mix\(|var\(--)/)
      }
    })
  }

  it('moves every grey when the ink moves, in one declaration', () => {
    const block = stylesSource().match(
      /:root\[data-ink\] \{([\s\S]*?)\n\}/,
    )?.[1]
    expect(block, 'the chosen-ink block').toBeDefined()
    const declared = [...(block ?? '').matchAll(/--([\w-]+):/g)].map(
      (m) => m[1],
    )
    expect(declared).toEqual(['foreground'])

    for (const name of ['card', 'popover', 'secondary', 'muted-foreground']) {
      expect(cssTokenSource(name), `--${name}`).toContain('var(--foreground)')
    }
  })

  it('keeps dark mode readable on the same mixes', () => {
    const ink = cssToken('foreground', 'dark')
    expect(luminance(ink), 'dark mode prints light on dark').toBeGreaterThan(
      0.8,
    )
    expect(luminance(cssToken('background', 'dark'))).toBeLessThan(0.05)
    for (const surface of SURFACES) {
      expect(
        contrast(
          cssToken('muted-foreground', 'dark'),
          cssToken(surface, 'dark'),
        ),
        `dark muted-foreground on --${surface}`,
      ).toBeGreaterThanOrEqual(4.5)
      expect(
        contrast(ink, cssToken(surface, 'dark')),
        `dark foreground on --${surface}`,
      ).toBeGreaterThanOrEqual(4.5)
    }
    expect(
      contrast(cssToken('card', 'dark'), cssToken('background', 'dark')),
    ).toBeLessThan(1.3)
    expect(cssToken('card', 'dark')).not.toBe(cssToken('background', 'dark'))
  })

  it('reproduces the sampled palette the frames were read off', () => {
    const SAMPLED: Record<string, string> = {
      background: '#fafafa',
      foreground: '#1c1c17',
      card: '#ededed',
      popover: '#f4f4f3',
      secondary: '#e4e4e1',
    }
    for (const [name, sampled] of Object.entries(SAMPLED)) {
      const got = cssToken(name)
      const where = `--${name} is ${got}, sampled ${sampled}`
      expect(Math.abs(luminance(got) - luminance(sampled)), where).toBeLessThan(
        0.02,
      )
      const channels = (hex: string) =>
        [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
      const drift = channels(got).map((v, i) =>
        Math.abs(v - channels(sampled)[i]),
      )
      expect(Math.max(...drift), where).toBeLessThanOrEqual(6)
    }
  })

  it('keeps the ink printed over a photograph light in both modes', () => {
    for (const mode of ['light', 'dark'] as const) {
      expect(
        luminance(cssToken('print-paper', mode)),
        `--print-paper in ${mode} mode`,
      ).toBeGreaterThan(0.8)
    }
  })
})

describe('the type scale', () => {
  const css = stylesSource()

  it('sets text-lg at the design 24px at 100%, not at Tailwind 18px', () => {
    expect(css.match(/--text-lg:\s*([^;]+);/)?.[1]?.trim()).toBe('24px')
    expect(css.match(/--text-lg--line-height:\s*([^;]+);/)?.[1]?.trim()).toBe(
      '1',
    )
  })

  it('sets the hero at the design 40/48, not at a Tailwind step', () => {
    expect(css.match(/--text-hero:\s*([^;]+);/)?.[1]?.trim()).toBe('40px')
    expect(css.match(/--text-hero--line-height:\s*([^;]+);/)?.[1]?.trim()).toBe(
      '48px',
    )
  })

  it('tracks the meta line at 2% of its size, not at a display tracking', () => {
    expect(
      css.match(/--text-meta--letter-spacing:\s*([^;]+);/)?.[1]?.trim(),
    ).toBe('0.02em')
  })

  it('never sets a heading larger than the hero', () => {
    const src = readFileSync(
      resolve(__dirname, '..', 'components', 'event-sections.tsx'),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\//g, '')
    expect(src).not.toMatch(/text-[45]xl/)
    expect(src).toContain('COLUMN_TITLE')
    expect(COLUMN_TITLE).toMatch(/text-lg/)
  })
})

describe('the Authentic Sans faces', () => {
  const css = stylesSource()

  it('ships every weight the stylesheet declares', () => {
    const srcs = [...css.matchAll(/url\('(\/fonts\/[^']+)'\)/g)].map(
      (m) => m[1],
    )
    expect(srcs.length).toBeGreaterThan(0)
    const shipped = new Set(readdirSync(resolve(PUBLIC, 'fonts')))
    for (const src of srcs) {
      expect(shipped.has(src.replace('/fonts/', '')), src).toBe(true)
    }
  })

  it('covers every font-weight the app actually asks for', () => {
    const covered = new Set<number>()
    for (const face of css.matchAll(FONT_WEIGHT)) {
      const [lo, hi] = weightRange(face[1])
      for (let w = lo; w <= hi; w += 100) covered.add(w)
    }
    for (const w of [400, 500, 600, 700]) {
      expect(covered.has(w), `no face serves font-weight ${w}`).toBe(true)
    }
  })

  it('declares each face at a weight the file itself can serve', () => {
    const faces = [...css.matchAll(/@font-face\s*\{([^}]+)\}/g)].map(
      (m) => m[1],
    )
    expect(faces.length).toBeGreaterThan(0)
    for (const face of faces) {
      const file = face.match(/url\('\/fonts\/([^']+)'\)/)?.[1]
      const weights = face.match(new RegExp(FONT_WEIGHT.source))
      expect(weights, face).not.toBeNull()
      const declared = weightRange((weights as RegExpMatchArray)[1])[1]
      expect(file, face).toBeTruthy()
      const otf = readFileSync(resolve(PUBLIC, 'fonts', file as string))
      // OS/2 is the table that states usWeightClass, at offset 4 into it.
      const tableCount = otf.readUInt16BE(4)
      let os2 = -1
      for (let i = 0; i < tableCount; i++) {
        const row = 12 + i * 16
        if (otf.toString('latin1', row, row + 4) === 'OS/2') {
          os2 = otf.readUInt32BE(row + 8)
        }
      }
      expect(os2, `${file} has no OS/2 table`).toBeGreaterThan(0)
      expect(otf.readUInt16BE(os2 + 4), file).toBe(declared)
    }
  })

  it('falls back to a grotesque, not to a serif', () => {
    const sans = css.match(/--font-sans:\s*([^;]+);/)?.[1] ?? ''
    expect(sans.startsWith("'Authentic Sans'")).toBe(true)
    expect(sans).toMatch(/Helvetica|Arial/)
    expect(sans).not.toMatch(/ui-serif|Georgia|Times|Cambria/)
  })
})
