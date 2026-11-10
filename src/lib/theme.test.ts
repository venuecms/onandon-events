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

// The theme was inverted from near-black to paper and ink, which is where
// contrast quietly dies: every colour chosen to sit on #131c1c now sits on
// #fafafa. These hold what no screenshot review would catch.

const PUBLIC = resolve(__dirname, '../../public')

const SURFACES = ['background', 'card', 'muted', 'popover'] as const

// Captured whole and split: matching the optional `lo hi` range as a group gives
// a value TypeScript types as a string and the runtime leaves undefined.
const FONT_WEIGHT = /font-weight:\s*([\d\s]+);/g

/** The `[lo, hi]` a `font-weight` declaration covers; `[n, n]` for one value. */
function weightRange(declared: string): [number, number] {
  const steps = declared.trim().split(/\s+/).map(Number)
  return [steps[0], steps[steps.length - 1]]
}

/** The `bg-[#hex]`/`text-[#hex]` pair out of one chip class string. */
function chipColors(entry: string): { bg: string; fg: string } {
  const bg = entry.match(/bg-\[(#[0-9a-f]{6})\]/)?.[1]
  const fg = entry.match(/text-\[(#[0-9a-f]{6})\]/)?.[1]
  if (!bg || !fg) throw new Error(`chip class is not a bg/text pair: ${entry}`)
  return { bg, fg }
}

describe('the Riso-Style theme', () => {
  it('is a light theme, with the ink and the paper the right way round', () => {
    // The one assertion that fails loudly if someone restores the dark tokens.
    expect(luminance(cssToken('background'))).toBeGreaterThan(0.8)
    expect(luminance(cssToken('foreground'))).toBeLessThan(0.05)
  })

  it('keeps body text and muted text readable on the paper', () => {
    const paper = cssToken('background')
    expect(contrast(cssToken('foreground'), paper)).toBeGreaterThanOrEqual(4.5)
    // Muted text is still text: AA for body size, not the 3:1 that would let a
    // decorative grey through, and against the card as well as the paper.
    for (const surface of SURFACES) {
      expect(
        contrast(cssToken('muted-foreground'), cssToken(surface)),
        `muted-foreground on --${surface}`,
      ).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast(cssToken('foreground'), cssToken('card'))).toBeGreaterThan(
      4.5,
    )
    // Panels separate from the paper without becoming a second background. A
    // narrow band on purpose, so a fill alone cannot mark an edge.
    expect(contrast(cssToken('card'), paper)).toBeLessThan(1.3)
    expect(cssToken('card')).not.toBe(paper)
  })

  it('gives the event card an edge its fill cannot provide', () => {
    // A coverless card is `bg-muted` on paper at 1.19:1, and every skeleton is
    // the same. Without a border nothing says where one card stops.
    expect(EVENT_CARD_SURFACE).toMatch(/\bborder\b/)
  })

  it('keeps the graphical accents visible as marks, in both modes', () => {
    // Graphical objects, so WCAG 1.4.11's 3:1 is the bar, not 4.5:1. Both
    // tokens are darker than the frames' samples, which clear it on nothing.
    for (const token of ['verified', 'highlight'] as const) {
      // cssToken falls back to :root, so without this a deleted .dark line
      // would leave every contrast assertion green on the light colour.
      expect(
        cssToken(token, 'dark'),
        `--${token} needs its own .dark value`,
      ).not.toBe(cssToken(token, 'light'))
      // Without the @theme entry, text-verified / text-highlight compile to no
      // CSS at all and the mark silently inherits whatever cascades to it.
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
    // VerifiedTick strokes the check in --background, so a token pair that
    // converged would leave a plain blue dot with no tick in it.
    expect(
      contrast(cssToken('background'), cssToken('verified')),
      'the check against its own disc',
    ).toBeGreaterThanOrEqual(3)
  })

  it('sends every link arrow through the highlight, not the ink', () => {
    // Both arrow marks print in the second ink; left to currentColor they
    // inherit the viewer's own. Found through the parser rather than a grep,
    // since the constant's name also appears in imports and comments.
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
        // One icon name, not every lucide Arrow*: the back link's ArrowLeft is
        // navigation chrome and prints muted.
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
    // The guard proves it can see both failures before it clears the app.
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
    // If the arrows moved into a shape this walk cannot see, the guard has
    // stopped checking anything.
    expect(arrows).toBeGreaterThanOrEqual(3)
  })

  it('prints every tag chip legibly, in both directions', () => {
    for (const entry of TAG_CHIP_CLASSES) {
      const { bg, fg } = chipColors(entry)
      expect(contrast(fg, bg), `${entry} label`).toBeGreaterThanOrEqual(4.5)
      // And the chip against the page it is printed on: a chip whose ink is near
      // the paper reads as a floating label, not a block.
      expect(
        contrast(bg, cssToken('background')),
        `${entry} on paper`,
      ).toBeGreaterThanOrEqual(3)
    }
  })

  it('uses venue accents dark enough to be read as text on paper', () => {
    // Coloured *text*, not fills, which is why the old accents could not survive
    // the inversion — #d9b40b on #fafafa is about 1.8:1.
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
    // The frames round nothing with a straight edge, so the ladder decides it
    // rather than each call site. Pinned rather than `calc()` off a base.
    const css = stylesSource()
    for (const step of ['sm', 'md', 'lg', 'xl', '2xl']) {
      const value = css.match(new RegExp(`--radius-${step}:\\s*([^;]+);`))?.[1]
      expect(value, `--radius-${step} is not pinned`).toBeDefined()
      expect(Number.parseFloat(value as string), `--radius-${step}`).toBe(0)
    }
    // The one exception the frames draw, so a blanket zero cannot silently
    // swallow it. 4px read off the node, where sampling had said ~3px.
    expect(css.match(/--radius-chip:\s*([^;]+);/)?.[1]?.trim()).toBe('4px')
  })
})

/** Every `riso-grain` layer a component mounts, with its opacity. */
type GrainLayer = { classes: string; opacity: number; overPhoto: boolean }

/**
 * Every shipped source file in the app, comments stripped. `.ts` as well as
 * `.tsx`, since a class string hoisted into a constant is the shape here.
 * Helpers are excluded: `src/test/theme.ts` names the utility in a regex and
 * an error message, which the count below would read as two layers.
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
      // Line comments only when they start a line, so a `https://` in a
      // string does not take the rest of it with them.
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, ''),
  )

/**
 * The two shapes a className is written in here, one capture group each. Two
 * patterns rather than an alternation, which leaves the unmatched group
 * undefined while TypeScript types every group as a string.
 */
const CLASS_ATTRIBUTE = [
  /className="([^"]*)"/g,
  /className=\{cn\(([\s\S]*?)\)\}/g,
]

/**
 * Found rather than listed: a hand-kept list fails open, leaving a new panel's
 * grain unmodelled by the veiled-AA guard below with nothing red. The count
 * against raw source is what keeps this honest, since the matching above knows
 * only two shapes.
 */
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
      // The one pass that prints onto a photograph rather than a theme token, so
      // it veils none of the surfaces below. COVER_PRINT and not `-z-10`, which
      // the panel passes carry too.
      overPhoto: /\bCOVER_PRINT\b/.test(classes),
    }
  })

/**
 * The opacities of the grain a panel prints under its own text, as fractions. A
 * second pass of the tile between the panel's fill and the page's layer, so text
 * on a panel reads through two.
 */
const PANEL_GRAIN: number[] = GRAIN_LAYERS.filter(
  (layer) => !layer.overPhoto,
).map((layer) => layer.opacity)

describe('the riso grain', () => {
  const tile = grainAmplitude(grainMask())
  const PAGE = ruleOpacity('body::before')

  it('accounts for every grain layer the app mounts', () => {
    // GRAIN_LAYERS knows two shapes, so a layer written a third way is unseen
    // and the AA guard below models less grain than the page has. The count
    // comes from raw source because the parsed list cannot catch that.
    const mentions = COMPONENT_SOURCES.reduce(
      (total, source) => total + (source.match(/\briso-grain\b/g)?.length ?? 0),
      0,
    )
    expect(GRAIN_LAYERS, 'riso-grain layers parsed').toHaveLength(mentions)

    // The utility can also be reached from the stylesheet. `body::before` is
    // modelled by name as PAGE; a second `@apply riso-grain` would not be, and
    // the binding pair clears AA by only 0.09.
    const applied = stylesSource().match(/@apply riso-grain\b/g) ?? []
    expect(
      applied,
      'riso-grain layers applied from the stylesheet',
    ).toHaveLength(1)
    expect(
      stylesSource().match(/body::before \{([\s\S]*?)\n\}/)?.[1],
      'the one applied layer is the page layer the guard models',
    ).toContain('@apply riso-grain')

    // Pinned, so adding a panel is a deliberate edit here rather than a silent
    // widening.
    expect(mentions, 'riso-grain layers in src/').toBe(4)
    expect(GRAIN_LAYERS.filter((l) => l.overPhoto)).toHaveLength(1)
    expect(PANEL_GRAIN, 'panel riso-grain layers').toHaveLength(3)
    for (const opacity of PANEL_GRAIN) {
      expect(opacity).toBeGreaterThan(0)
      expect(opacity).toBeLessThan(1)
    }
  })

  // How far one layer moves a pixel of paper, in 0-255 levels. Read off the
  // tokens rather than written down, or moving the ink would quietly rescale
  // both the floor and the ceiling below.
  const level = (hex: string): number => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    return 0.299 * r + 0.587 * g + 0.114 * b
  }
  // --ink-default and not --foreground: the grain paints the former, and the two
  // are only equal until someone derives --foreground from something else.
  const INK_RANGE = level(cssToken('paper')) - level(cssToken('ink-default'))

  it('lays down the speckle the design prints, and no more', () => {
    // Bounded on both sides, because the grain has been wrong in both: one
    // tile composited to 1.3 levels out of 255 and read as a flat page,
    // another to 13.8 and passed a one-sided floor by three times.
    //
    // The design frame exports at 1:1, so its page background samples the
    // grain directly: 3.71 levels of deviation. 3 and 6 are bounds, not a
    // tolerance.
    const spread = INK_RANGE * PAGE * tile.deviation
    expect(spread, 'levels of grain on the paper').toBeGreaterThan(3)
    expect(spread, 'levels of grain on the paper').toBeLessThan(6)
  })

  it('spends its opacity on speckle rather than on dimming the paper', () => {
    // Raw fractal noise is a cloud centred on half opacity, so most of what it
    // paints is a flat veil; seeing it would have cost an opacity of 1.4. The
    // linear transfer pulls the cloud down until the clamp at zero bites, so
    // deviation against mean is what measures it.
    //
    // 0.5 rather than this tile's 0.605, since the design is the ceiling too:
    // the frame puts the ratio at 0.606 and a clipped tile sat at 2.15, which
    // is a different material rather than a better-tuned one.
    expect(tile.deviation / tile.mean, 'speckle against veil').toBeGreaterThan(
      0.5,
    )
    // And the veil it does leave stays a veil: a tenth of the ink at full
    // opacity, so the page's layer costs the paper single-digit levels.
    const veil = INK_RANGE * PAGE * tile.mean
    expect(veil, 'levels of brightness lost to the grain').toBeLessThan(12)
  })

  it('prints the grain in the default ink, which the picker cannot tint', () => {
    // Wired to --foreground the grain read as a coloured wash rather than as
    // print, so the speckle comes off --ink-default. Both modes still need
    // their own, or a near-black speckle sits on near-black paper.
    const utility = stylesSource().match(/@utility riso-grain \{([\s\S]*?)\n\}/)
    expect(utility?.[1]).toContain('mask-image:')
    expect(utility?.[1]).toMatch(/background-color:[^;]*var\(--ink-default\)/)
    expect(
      utility?.[1],
      'the grain must not follow the chosen ink',
    ).not.toMatch(/background-color:[^;]*var\(--foreground\)/)

    // The picker's one declaration has to miss this token, since --ink-default
    // is the source --foreground is derived from.
    const picker = stylesSource().match(/:root\[data-ink\] \{([\s\S]*?)\n\}/)
    expect(picker?.[1], 'the chosen-ink block').toBeDefined()
    expect(picker?.[1]).not.toContain('--ink-default:')

    // And the two modes still disagree about it, or the dark page would print a
    // near-black grain on near-black paper.
    expect(cssToken('ink-default', 'light')).not.toBe(
      cssToken('ink-default', 'dark'),
    )

    // A mask reads alpha, so any RGB in the tile is at best ignored and at
    // worst a grey someone later mistakes for the grain's colour.
    expect(grainMask()).toMatch(
      /values='0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0'/,
    )
  })

  it('prints a continuous tooth rather than a dither of hard specks', () => {
    // The shape of the noise, which a mean/deviation pair cannot see: two
    // tiles can carry the same pair and print different materials. This bound
    // used to run the other way, holding the tile *under* 25% partial pixels;
    // the design does the opposite, ink on all but ~1.4% of pixels in a
    // unimodal distribution. 25% is roughly where a tooth stops being one.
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
    // Pins `baseFrequency`, which every number above is blind to: at 0.05 the
    // tile measures the same mean, deviation and partial share while printing
    // 20px clouds. What separates them is whether a pixel predicts its
    // neighbour — 0.158 here, 0.96 for clouds. The bound stays loose because
    // the design's grain is a weave (0.042 across, 0.217 down).
    expect(
      grainNeighbourCorrelation(grainTile(grainMask())),
      'how much one pixel of grain predicts the next',
    ).toBeLessThan(0.25)
  })

  it('paints the tile at the size it was rasterised for', () => {
    // The assertion above pins the noise against the tile's own pixel grid,
    // and `mask-size` maps that grid onto the page: `mask-size: 540px` prints
    // the same measurements at three times the scale, which is blotches.
    const utility = stylesSource().match(
      /@utility riso-grain \{([\s\S]*?)\n\}/,
    )?.[1]
    const painted = utility?.match(/mask-size:\s*([\d.]+)px\s+([\d.]+)px;/)
    expect(painted, 'riso-grain paints its tile at a pixel size').toBeTruthy()

    // Against the tile's own attributes rather than a literal, so the pair can be
    // retuned together but not apart.
    const svg = grainMask()
    const declared = (axis: string): string =>
      svg.match(new RegExp(`<svg[^>]*\\b${axis}='(\\d+)'`))?.[1] ?? ''
    expect(painted?.[1], 'mask width against the tile').toBe(declared('width'))
    expect(painted?.[2], 'mask height against the tile').toBe(
      declared('height'),
    )
  })

  it('leaves body text clearing AA through the veil it prints over', () => {
    // The AA checks above measure the tokens, and nobody reads the tokens:
    // body::before lays ink over the text *and* the surface under it, and
    // because the veil is ink it costs a dark-on-light pair more than the
    // paper alone. The rendered ratio is always below the token pair's, which
    // is what makes the grain's opacity an accessibility decision.
    //
    // The binding pair is light --muted-foreground on --card at 4.59 against
    // the 4.5 floor. The panel layers bind first despite being the smaller
    // number, since a panel veils the surface without veiling its text.
    //
    // Measured over a 3px window — about a stroke of body text — so this
    // covers the 14-16px text it is tuned for and not --text-meta at 10px,
    // which reads 4.36.
    //
    // A distribution of *ratios* rather than a quantile of the veil: the
    // heaviest veil is the text's best case and the surface's worst, so a
    // worst case built from each one's own quantile never occurs. Both come
    // off the same tile position, asserted at the 5th percentile.
    //
    // A panel takes two passes and the page one, since a panel's layer sits at
    // `-z-10` and never prints over a glyph. Panel opacities are read off the
    // components, because the failure mode is the two drifting, and only the
    // heaviest — they are alternatives rather than a stack.
    const tilePixels = grainTile(grainMask())
    const page = { opacity: PAGE, offset: [0, 0] as [number, number] }
    const pageField = grainStrokeField(tilePixels, [page], 3)

    // Worst alignment wins: the page's layer is fixed to the viewport and a
    // panel's to the panel, so every offset is reachable. Near register is the
    // bad case — the speckles correlate and the darkest windows darken.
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

    /** The 5th percentile of a pair's contrast over every stroke position. */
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

    /** The same, at whichever alignment of the two layers reads worst. */
    const rendered = (
      ink: string,
      text: string,
      surface: string,
      fields: Float64Array[],
    ): number =>
      Math.min(...fields.map((f) => atAlignment(ink, text, surface, f)))

    // The veil prints in --ink-default, not the viewer's pick, which makes
    // this the worst case: a chosen ink is held to contrast with the paper, so
    // none lays down a heavier veil than the default.
    for (const mode of ['light', 'dark'] as const) {
      const ink = cssToken('ink-default', mode)
      for (const surface of SURFACES) {
        // --background is the page itself: one layer on each side, so there is no
        // second alignment to sweep.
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
    // A grain that scrolls with the content reads as a texture printed on the
    // screen rather than the page, and repaints every frame.
    expect(rule).toContain('inset: 0')
    expect(css).toMatch(/@media print \{\s*body::before \{\s*display: none;/)
  })
})

describe('the theme greys', () => {
  // The tokens allowed to state a colour outright: the two sources, and the
  // colours that are not greys at all. Everything else has to be a mix.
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
    // The one surface that deliberately does not invert — see the test below.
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
        // Either a mix of the ink or an alias of one; `var(--paper)` is fine,
        // since the paper is a source.
        expect(source, `--${name}`).toMatch(/^(color-mix\(|var\(--)/)
      }
    })
  }

  it('moves every grey when the ink moves, in one declaration', () => {
    // The picker sets --ink and nothing else, so every grey has to fall out of
    // that. Restating tokens by hand left the panel greys neutral, which gave
    // a chosen ink coloured text on grey panels.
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
    // Dark mode shares every percentage with light rather than restating the
    // greys, so the contrast its own literals used to assert is asserted here.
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
    // The mixes restate the sampled palette rather than inventing one, so they
    // are held to the hexes they replaced within a percentage's rounding.
    // --muted-foreground and --verified are out: both are chosen by contrast
    // rather than by sampling, and the veiled-contrast test governs them.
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
      // Hue is held loosely on purpose: the frames sample these greys neutral,
      // but the ink they are mixed from is warm, so a shade of it cannot be.
      const channels = (hex: string) =>
        [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
      const drift = channels(got).map((v, i) =>
        Math.abs(v - channels(sampled)[i]),
      )
      expect(Math.max(...drift), where).toBeLessThanOrEqual(6)
    }
  })

  it('keeps the ink printed over a photograph light in both modes', () => {
    // The single paper that must not follow dark mode: the dark paper would
    // print near-black text on a photograph.
    for (const mode of ['light', 'dark'] as const) {
      expect(
        luminance(cssToken('print-paper', mode)),
        `--print-paper in ${mode} mode`,
      ).toBeGreaterThan(0.8)
    }
  })
})

describe('the type scale', () => {
  // Bound variables on the design node, so unlike the colours these are exact
  // rather than measured.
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
    // Figma letterSpacing is a percentage of the size: 2 on the 10px step is
    // 0.2px. Read as a flat 0.08em this line set ~4x loose.
    expect(
      css.match(/--text-meta--letter-spacing:\s*([^;]+);/)?.[1]?.trim(),
    ).toBe('0.02em')
  })

  it('never sets a heading larger than the hero', () => {
    // Guards the ordering rather than a literal class, since the failure is
    // "a heading outgrew the hero". Comments stripped first, because the note
    // explaining this names the class it moved away from.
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
    // A @font-face pointing at a missing file fails silently — the browser
    // uses the fallback and the page still looks like a page.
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
    // Tailwind's `font-medium` is 500 and the release has no 500 face. A
    // missing weight is not an error anywhere: the browser picks the nearest,
    // so `font-medium` and body text come out identical. Expanding each
    // declared range makes the gap show up here instead.
    const covered = new Set<number>()
    for (const face of css.matchAll(FONT_WEIGHT)) {
      const [lo, hi] = weightRange(face[1])
      for (let w = lo; w <= hi; w += 100) covered.add(w)
    }
    // The weights the utilities in src/ reach for.
    for (const w of [400, 500, 600, 700]) {
      expect(covered.has(w), `no face serves font-weight ${w}`).toBe(true)
    }
  })

  it('declares each face at a weight the file itself can serve', () => {
    // The file names are the designer's grades, not CSS weights. Mapping them
    // by eye would claim a weight the font does not have, and synthetic
    // bolding over a real bold shows up on only one platform.
    const faces = [...css.matchAll(/@font-face\s*\{([^}]+)\}/g)].map(
      (m) => m[1],
    )
    expect(faces.length).toBeGreaterThan(0)
    for (const face of faces) {
      const file = face.match(/url\('\/fonts\/([^']+)'\)/)?.[1]
      const weights = face.match(new RegExp(FONT_WEIGHT.source))
      expect(weights, face).not.toBeNull()
      // The upper bound of a range is the weight the face really is; the lower
      // bound is the gap it is being asked to cover.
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
    // The free release has no å Å æ Æ ß, so Nordic venue names will render one
    // letter from the fallback; which family that is decides whether it reads
    // as a slightly-off letter or a different typeface mid-word.
    const sans = css.match(/--font-sans:\s*([^;]+);/)?.[1] ?? ''
    expect(sans.startsWith("'Authentic Sans'")).toBe(true)
    expect(sans).toMatch(/Helvetica|Arial/)
    // `sans-serif` itself contains "serif", so match named serif families rather
    // than the substring.
    expect(sans).not.toMatch(/ui-serif|Georgia|Times|Cambria/)
  })
})
