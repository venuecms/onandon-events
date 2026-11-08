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

// VEN-1030 turned the app over from the near-black App View v0 theme to the
// Riso-Style one: paper, ink, and a palette of deep riso inks for the chips.
// An inversion like that is where contrast quietly dies — every colour that
// was chosen to sit on #131c1c is now sitting on #fafafa — so the things
// worth holding are the ones no screenshot review would catch.

const PUBLIC = resolve(__dirname, '../../public')

// The surfaces text and marks actually land on: the page, the panels, and
// the menus. One list — several tests each holding a hand-copied set is how
// one of them goes stale when a surface is added.
const SURFACES = ['background', 'card', 'muted', 'popover'] as const

// `font-weight` takes either one number or a `lo hi` range, and matching the
// range as an optional group gives a value TypeScript types as a string and
// the runtime leaves undefined. Captured whole and split instead.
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
    // The whole point of the change, and the one assertion that fails loudly
    // if someone restores the dark tokens without reverting the rest.
    expect(luminance(cssToken('background'))).toBeGreaterThan(0.8)
    expect(luminance(cssToken('foreground'))).toBeLessThan(0.05)
  })

  it('keeps body text and muted text readable on the paper', () => {
    const paper = cssToken('background')
    expect(contrast(cssToken('foreground'), paper)).toBeGreaterThanOrEqual(4.5)
    // Muted text is still text — AA for body size, not the 3:1 that would
    // let a decorative grey through. Against the card as well as the paper:
    // most of what wears `text-muted-foreground` sits inside a panel (the
    // activity feed, the onboarding and login cards, the map pin card), and
    // a grey tuned to the paper alone lands under AA in all of them.
    for (const surface of SURFACES) {
      expect(
        contrast(cssToken('muted-foreground'), cssToken(surface)),
        `muted-foreground on --${surface}`,
      ).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast(cssToken('foreground'), cssToken('card'))).toBeGreaterThan(
      4.5,
    )
    // Panels (activity cards, the follow rail) have to separate from the
    // paper without becoming a second background. Deliberately a very
    // narrow band — which is also why anything relying on the fill *alone*
    // to mark its edge needs a border instead; see EVENT_CARD_SURFACE.
    expect(contrast(cssToken('card'), paper)).toBeLessThan(1.3)
    expect(cssToken('card')).not.toBe(paper)
  })

  it('gives the event card an edge its fill cannot provide', () => {
    // A coverless card is `bg-muted` on paper at 1.19:1, and every skeleton
    // is the same. Without a border there is nothing on screen to say where
    // one card stops and the next starts.
    expect(EVENT_CARD_SURFACE).toMatch(/\bborder\b/)
  })

  it('keeps the graphical accents visible as marks, in both modes', () => {
    // Marks that carry meaning in a colour of their own: the verified tick
    // (VEN-1032) and the link arrows' red highlight (VEN-1044). Both are
    // graphical objects, so WCAG 1.4.11's 3:1 is the bar, not the 4.5:1 for
    // text — held on every surface a venue name or a link lands on. The
    // frames sample the tick at #3fadd8, 2.46:1 on the paper and clearing
    // it on nothing, which is why these are the tokens deliberately darker
    // than what was sampled; the highlight has no sampled value yet (see
    // its note in styles.css) and is held to the same bar.
    for (const token of ['verified', 'highlight'] as const) {
      // Each accent restates a dark value of its own. cssToken falls back
      // to :root when .dark omits a token, and the light value happens to
      // clear the dark surfaces too — so without this, deleting the .dark
      // line would leave every contrast assertion green while dark mode
      // prints the light-mode colour.
      expect(
        cssToken(token, 'dark'),
        `--${token} needs its own .dark value`,
      ).not.toBe(cssToken(token, 'light'))
      // And the bridge into Tailwind: without the @theme entry,
      // text-verified / text-highlight compile to no CSS at all, and the
      // mark silently inherits whatever colour cascades to it.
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
    // The check knocked out of the verified disc — VerifiedTick strokes it
    // in --background, so a token pair that converged would leave a plain
    // blue dot with no tick in it.
    expect(
      contrast(cssToken('background'), cssToken('verified')),
      'the check against its own disc',
    ).toBeGreaterThanOrEqual(3)
  })

  it('sends every link arrow through the highlight, not the ink', () => {
    // Two arrow marks, one rule: the ↗ icon inside the shared outbound-link
    // anchor and the lineup's ↘ glyph both print in the second ink. Left to
    // currentColor they inherit the link's own colour — the viewer's ink —
    // and VEN-1044 was exactly that, a teal arrow riding a teal link.
    //
    // Found through the parser, not a text grep: the constant's name also
    // appears in import lines and comments, which a grep accepts as usage
    // (the trap #/test/source-scan exists for). The credit glyph beside
    // "Event listed by" is excluded by shape rather than by file name — it
    // sits inline in the credit's own muted sentence (PublisherCredit), not
    // inside an element carrying EXTERNAL_LINK_CLASS.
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
    // One spelling of the JSX element probe — the walker matches marks by
    // tag name, and a second hand-rolled copy per mark is how one rots.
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
        // The ↘ mark by its one icon name — deliberately not every lucide
        // Arrow*: the back link's ArrowLeft is navigation chrome and prints
        // muted on purpose, so a blanket rule would flag it.
        if (element && tag === 'ArrowDownRight') {
          arrows++
          if (!inHighlight(source, element)) offenders.push(`${where}: ↘`)
        }
        // The glyph the icon replaced: a bare ↘ typed back into JSX is the
        // same mark outside the one component, so it stays an offender.
        if (ts.isJsxText(node) && node.text.trim() === '↘') {
          arrows++
          if (!inHighlight(source, owningElement(node)))
            offenders.push(`${where}: ↘`)
        }
      })
      return { arrows, offenders }
    }
    // The guard proves it can see both failures before it clears the app:
    // an ink ↗ inside the shared anchor, and a bare ↘.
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
    // And that the credit glyph's shape — same icon, muted row, no
    // EXTERNAL_LINK_CLASS — is not its business.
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
    // stopped checking anything — the two routes draw an ↗ each through the
    // shared link class, and every ↘ in the app is AnnotationArrow's one
    // ArrowDownRight icon (event-chrome.tsx), which is why the floor sits
    // at three.
    expect(arrows).toBeGreaterThanOrEqual(3)
  })

  it('prints every tag chip legibly, in both directions', () => {
    for (const entry of TAG_CHIP_CLASSES) {
      const { bg, fg } = chipColors(entry)
      // The chip's own label.
      expect(contrast(fg, bg), `${entry} label`).toBeGreaterThanOrEqual(4.5)
      // And the chip against the page it is printed on: a chip whose ink is
      // near the paper would read as a floating label, not a block.
      expect(
        contrast(bg, cssToken('background')),
        `${entry} on paper`,
      ).toBeGreaterThanOrEqual(3)
    }
  })

  it('uses venue accents dark enough to be read as text on paper', () => {
    // These are coloured *text*, not fills, which is why the old accents
    // could not survive the inversion — #d9b40b on #fafafa was about 1.8:1.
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
    // The frames round nothing with a straight edge, and `rounded-lg` is on
    // two dozen elements — so the ladder is where that is decided, not each
    // call site. Pinned values rather than `calc()` off a base: the first
    // pass at this rewrote --radius and left every derived step at exactly
    // the size it already was, which looks like a change and is not one.
    const css = stylesSource()
    for (const step of ['sm', 'md', 'lg', 'xl', '2xl']) {
      const value = css.match(new RegExp(`--radius-${step}:\\s*([^;]+);`))?.[1]
      expect(value, `--radius-${step} is not pinned`).toBeDefined()
      expect(Number.parseFloat(value as string), `--radius-${step}`).toBe(0)
    }
    // The one exception the frames do draw, so a blanket zero cannot
    // silently swallow it. 4px exactly: the chip node reads `rounded-[4px]`
    // off the Figma MCP server, where sampling the render had said ~3px.
    expect(css.match(/--radius-chip:\s*([^;]+);/)?.[1]?.trim()).toBe('4px')
  })
})

// VEN-1038. Two halves of one complaint: there was no grain anywhere on the
// site, and the greys did not follow the ink.
/** Every `riso-grain` layer a component mounts, with its opacity. */
type GrainLayer = { classes: string; opacity: number; overPhoto: boolean }

/**
 * Every shipped source file in the app, comments stripped.
 *
 * `.ts` as well as `.tsx`: a class string hoisted into a constant is the
 * established shape here — EVENT_CARD_SURFACE and COLUMN_TITLE both live in
 * lib/layout.ts — so a sweep of components alone would miss a grain layer
 * written the way this codebase already writes its classes.
 *
 * Test files and the test helpers are out, and have to be: `src/test/theme.ts`
 * names the utility in a regex and in an error message, neither of which is a
 * layer, and the count below would read them as two.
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
      // Comments go first so the count below cannot be fooled by prose. The
      // notes on these layers name the utility, several times each. Line
      // comments only when they start a line, so a `https://` in a string
      // does not take the rest of it with them.
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, ''),
  )

/**
 * The two shapes a className is written in here, one capture group each.
 *
 * Two patterns rather than one alternation, because an alternation leaves
 * whichever group did not match undefined while TypeScript types every group
 * as a string — so the `??` that picks between them is a lie the compiler
 * cannot see and the linter rejects. A pattern with a single group is
 * honestly typed.
 */
const CLASS_ATTRIBUTE = [
  /className="([^"]*)"/g,
  /className=\{cn\(([\s\S]*?)\)\}/g,
]

/**
 * Every `riso-grain` layer in the app, found rather than listed.
 *
 * Found and not listed because a hand-kept list fails open in the direction
 * that matters: a new panel with its own grain under its text would go
 * unmodelled by the veiled-AA guard below and nothing would be red. The test
 * that counts these against the raw source is what keeps the finding honest,
 * since the matching above only knows two shapes.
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
      // The one pass that prints onto a photograph rather than onto a theme
      // token. No token pair is asserted there — the legibility wash under
      // the header block is what carries that — so it is not a veil over any
      // of the surfaces below. COVER_PRINT and not `-z-10`, which it also
      // carries: the panel passes do too, so that would match everything.
      overPhoto: /\bCOVER_PRINT\b/.test(classes),
    }
  })

/**
 * The opacities of the grain a panel prints under its own text, as fractions.
 *
 * A second pass of the tile between the panel's fill and the page's layer, so
 * text on a panel reads through two.
 */
const PANEL_GRAIN: number[] = GRAIN_LAYERS.filter(
  (layer) => !layer.overPhoto,
).map((layer) => layer.opacity)

describe('the riso grain', () => {
  const tile = grainAmplitude(grainMask())
  const PAGE = ruleOpacity('body::before')

  it('accounts for every grain layer the app mounts', () => {
    // GRAIN_LAYERS is built by matching `className=` in two shapes, so on its
    // own it fails open: a layer written in some third form — a template
    // literal, a class string hoisted into a .ts constant — is simply not
    // seen, and the AA guard below then models a page that has more grain on
    // it than the guard knows about. Counting the parsed list against itself
    // cannot catch that, so the count comes from the raw source instead.
    //
    // Comments are stripped from COMPONENT_SOURCES before this, which is what
    // makes a bare occurrence count mean something: every `riso-grain` left
    // in the text is one in a class string.
    const mentions = COMPONENT_SOURCES.reduce(
      (total, source) => total + (source.match(/\briso-grain\b/g)?.length ?? 0),
      0,
    )
    expect(GRAIN_LAYERS, 'riso-grain layers parsed').toHaveLength(mentions)

    // The same hole on the other side of the wall. Both counts above read
    // class strings in src/, and the utility can equally be reached from the
    // stylesheet — `body::before` reaches it that way itself. That one is
    // modelled, by name, as PAGE; a second `@apply riso-grain` anywhere in
    // the sheet would not be, and the AA guard would then be reasoning about
    // a page with less grain on it than it has. The margin that leaves is
    // small enough to matter now: the binding pair clears AA by 0.09, and
    // the panel layers trip it at 0.24 against the 0.18 they carry.
    const applied = stylesSource().match(/@apply riso-grain\b/g) ?? []
    expect(
      applied,
      'riso-grain layers applied from the stylesheet',
    ).toHaveLength(1)
    expect(
      stylesSource().match(/body::before \{([\s\S]*?)\n\}/)?.[1],
      'the one applied layer is the page layer the guard models',
    ).toContain('@apply riso-grain')

    // And pinned to what the app has today, so adding a panel is a deliberate
    // edit here rather than a silent widening of what the guard covers.
    // Four: the event card's photo pass and its header pass, the activity
    // card, and the venue News card (VEN-1075) — all but the photo pass are
    // panel passes the veiled-AA guard below models.
    expect(mentions, 'riso-grain layers in src/').toBe(4)
    expect(GRAIN_LAYERS.filter((l) => l.overPhoto)).toHaveLength(1)
    expect(PANEL_GRAIN, 'panel riso-grain layers').toHaveLength(3)
    for (const opacity of PANEL_GRAIN) {
      expect(opacity).toBeGreaterThan(0)
      expect(opacity).toBeLessThan(1)
    }
  })

  // How far one layer of grain moves a pixel of paper, in 0-255 levels. The
  // paper and the ink are the two ends the speckle swings between, so the
  // spread it can produce is the distance between them times the share of
  // the ink the layer actually lays down.
  //
  // Read off the tokens rather than written down: the levels these resolve
  // to today are 250 and 27, and hardcoding that pair would quietly rescale
  // both the floor below and the ceiling under it the moment the ink or the
  // paper moves — which is exactly the drift this file exists to stop.
  const level = (hex: string): number => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    return 0.299 * r + 0.587 * g + 0.114 * b
  }
  // --ink-default and not --foreground: the grain paints the former, and the
  // two are only equal until someone derives --foreground from something
  // else — at which point this would quietly rescale both the floor below
  // and the ceiling under it against a colour the grain never uses.
  const INK_RANGE = level(cssToken('paper')) - level(cssToken('ink-default'))

  it('lays down the speckle the design prints, and no more', () => {
    // The assertion this file was missing, now bounded on both sides,
    // because the grain has been wrong in both directions.
    //
    // Too faint: the tile shipped in VEN-1030 was in the stylesheet,
    // compiled correctly into body::before, and invisible — fractal noise at
    // a deviation of 0.119 behind an opacity of 0.25, which composites to
    // 1.3 levels of movement out of 255. It read as a flat page, which is
    // what the issue reported.
    //
    // Too strong: VEN-1038's answer composited to 13.8 levels, and passed
    // the one-sided floor that replaced it by a factor of three. Nothing
    // here could tell that from a hit, because there was no number to miss.
    //
    // There is one now. The App View frame at node 282-4983 exports at 1:1,
    // so its page background is a direct sample of the grain the design
    // prints: measured over the 18k clean 16px patches in it, the deviation
    // is 3.71 levels. That is the target, and this tile lands on it.
    //
    // 3 and 6 are the bounds rather than a tolerance — clear of the 1.3 that
    // was reported as invisible, clear of the 13.8 that overshot, and loose
    // enough either way that tuning the look does not fight the test.
    const spread = INK_RANGE * PAGE * tile.deviation
    expect(spread, 'levels of grain on the paper').toBeGreaterThan(3)
    expect(spread, 'levels of grain on the paper').toBeLessThan(6)
  })

  it('spends its opacity on speckle rather than on dimming the paper', () => {
    // The trap the first tile fell into, and the reason it could not simply
    // be turned up: raw fractal noise is a cloud centred on half opacity, so
    // most of what it paints is a flat veil and only the variation around it
    // reads as grain. Turning that up far enough to see costs the paper more
    // than the grain is worth — at its deviation it would have needed an
    // opacity of 1.4.
    //
    // The tile here is fractal noise too; what keeps it out of that trap is
    // the linear transfer pulling the cloud down until the clamp at zero
    // starts to bite, not the noise function. Deviation against mean is the
    // thing that measures it, so that is what is asserted. The VEN-1030 tile
    // sat at 0.119/0.500, or 0.24.
    //
    // 0.5 and not higher, even though this tile reads 0.605, because the
    // design is the ceiling here as much as the floor: the same frame that
    // sets the deviation above puts the grain's own ratio at 0.606, and
    // VEN-1038's clipped tile sat at 2.15 — a sparse spatter of hard specks,
    // which is a different material from the one the design prints and not
    // a better-tuned version of it. A floor this file can pass with 2.15 is
    // the price of not asserting a shape the next retune has to argue with;
    // what pins the shape instead is the assertion below.
    expect(tile.deviation / tile.mean, 'speckle against veil').toBeGreaterThan(
      0.5,
    )
    // And the veil it does leave stays a veil: a tenth of the ink at full
    // opacity, so the page's layer costs the paper single-digit levels.
    const veil = INK_RANGE * PAGE * tile.mean
    expect(veil, 'levels of brightness lost to the grain').toBeLessThan(12)
  })

  it('prints the grain in the default ink, which the picker cannot tint', () => {
    // VEN-1043. VEN-1038 wired the grain to --foreground so it would follow a
    // chosen ink; seen on the page that reads as a coloured wash over the
    // paper rather than as print, so the speckle comes off --ink-default
    // instead. Both modes still get their own, because a near-black speckle
    // on near-black paper is no speckle at all.
    const utility = stylesSource().match(/@utility riso-grain \{([\s\S]*?)\n\}/)
    expect(utility?.[1]).toContain('mask-image:')
    expect(utility?.[1]).toMatch(/background-color:[^;]*var\(--ink-default\)/)
    expect(
      utility?.[1],
      'the grain must not follow the chosen ink',
    ).not.toMatch(/background-color:[^;]*var\(--foreground\)/)

    // The assertion that actually holds the behaviour, rather than the one
    // above that holds the spelling: the picker's one declaration has to miss
    // this token. --ink-default is the source --foreground is derived from,
    // so a later edit that moved the picker onto it would silently put the
    // tint back.
    const picker = stylesSource().match(/:root\[data-ink\] \{([\s\S]*?)\n\}/)
    expect(picker?.[1], 'the chosen-ink block').toBeDefined()
    expect(picker?.[1]).not.toContain('--ink-default:')

    // And the two modes do still disagree about it, or the dark page would
    // print a near-black grain on near-black paper.
    expect(cssToken('ink-default', 'light')).not.toBe(
      cssToken('ink-default', 'dark'),
    )

    // The tile itself has to be colourless for any of this to mean anything:
    // a mask reads alpha, so any RGB in it is at best ignored and at worst a
    // grey someone will later mistake for the grain's colour.
    expect(grainMask()).toMatch(
      /values='0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0'/,
    )
  })

  it('prints a continuous tooth rather than a dither of hard specks', () => {
    // The shape of the noise, which a mean/deviation pair cannot see: two
    // tiles can carry the same pair and print entirely different materials.
    //
    // This assertion ran the other way round until VEN-1043 could open the
    // Figma. VEN-1038 read the first tile's invisibility as a cloud that
    // needed clipping into discrete grains, and clipped hard — slope 8 on
    // the transfer, leaving 75% of the tile bare paper and 5% solid ink,
    // with the rest only the edges of 1px dots. The test it wrote held the
    // tile to *under* 25% partial pixels.
    //
    // The design does the opposite. On the page background of node
    // 282-4983, ink lands on all but about 1.4% of the pixels, and the
    // distribution of it is unimodal — a peak at 4 levels of ink tailing off
    // to 23, with nothing like the bare-paper spike a dither leaves. It is a
    // fine continuous tooth, not a spatter, and the first tile's mistake was
    // being six times too weak at roughly the right shape.
    //
    // So the bound is inverted, and kept loose on the bare side: the clamp
    // at zero that gives the composited grain its one-sided tail does leave
    // some share of the tile bare, and that share is a tuning knob rather
    // than a defect. 25% is where it stops being a tooth. The clipped tile
    // measured 74% bare and 11% partial, so it fails both of these.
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
    // The assertion that pins `baseFrequency`, which every number above is
    // blind to. An amplitude and a shape say nothing about how big the
    // resulting marks are: at baseFrequency 0.05 this same tile measures the
    // same mean, the same deviation and the same share of partial pixels —
    // passing every assertion above — while printing 20px clouds across the
    // page.
    //
    // What separates them is whether a pixel predicts its neighbour. This
    // tile reads 0.158, and 20px clouds read 0.96.
    //
    // 0.25 is a looser threshold against that than it looks, and VEN-1043
    // moved the tile toward it: the design's own grain is a weave rather
    // than anything isotropic — 0.042 across and 0.217 down on node
    // 282-4983 — and baseFrequency 0.55 splits that pair where the 0.9 this
    // replaces sat at -0.10, finer than the design. So the headroom here is
    // deliberately spent, and a tile that wanted more would be claiming the
    // design is blotchier than it measures.
    expect(
      grainNeighbourCorrelation(grainTile(grainMask())),
      'how much one pixel of grain predicts the next',
    ).toBeLessThan(0.25)
  })

  it('paints the tile at the size it was rasterised for', () => {
    // The hole the assertion above leaves open on its own. It pins the noise
    // against the tile's *own* pixel grid, and `mask-size` is what maps that
    // grid onto the page — so `mask-size: 540px` prints the same measurements
    // at three times the scale, which is blotches, with every other grain
    // assertion in this file still green.
    const utility = stylesSource().match(
      /@utility riso-grain \{([\s\S]*?)\n\}/,
    )?.[1]
    const painted = utility?.match(/mask-size:\s*([\d.]+)px\s+([\d.]+)px;/)
    expect(painted, 'riso-grain paints its tile at a pixel size').toBeTruthy()

    // Against the tile's own attributes rather than a literal, so the pair
    // can be retuned together but not apart.
    const svg = grainMask()
    const declared = (axis: string): string =>
      svg.match(new RegExp(`<svg[^>]*\\b${axis}='(\\d+)'`))?.[1] ?? ''
    expect(painted?.[1], 'mask width against the tile').toBe(declared('width'))
    expect(painted?.[2], 'mask height against the tile').toBe(
      declared('height'),
    )
  })

  it('leaves body text clearing AA through the veil it prints over', () => {
    // The assertion the AA checks above cannot make. They measure the tokens;
    // nobody reads the tokens. body::before lays ink over the text *and* the
    // surface under it, and because the veil is ink it costs a dark-on-light
    // pair more than it costs the paper alone — so the rendered ratio is
    // always below the one a token pair reports.
    //
    // This is the test that makes the grain's opacity an accessibility
    // decision rather than a visual one. The pair that binds is light
    // --muted-foreground on --card: 4.59 here against the 4.5 floor, 4.69 at
    // the median stroke, and 4.42 in the single worst 3px window at the
    // worst alignment.
    //
    // Which layer is the binding one changed in VEN-1043. Holding the other
    // where it ships, body::before fails this at 0.34 and the panel layers
    // fail it at 0.24 — so the panels, at 0.18, are now the tight ones and
    // the page's 0.22 has half as much again in hand. That is the opposite
    // of the arrangement VEN-1038 left, where the panels had been cut to
    // 0.06 to buy the page's layer room, and it is the retuned tile that
    // paid for it: matching the design's deviation took the tile from 0.28
    // to 0.076, a quarter of the speckle on the same veil, and the panels
    // went up to 0.18 because the design puts 1.81x as much ink on a panel
    // as on the page around it. Panels still cost this pair more per unit
    // than the page does — they veil the surface without veiling the text
    // on it — which is why they bind first at a smaller number.
    //
    // Measured over a stroke and not over the page, because the mean of a
    // textured layer is not what a letter is read through: compositing the
    // mean models a veil that is nowhere in particular, and compositing the
    // per-pixel maximum models one no reader perceives, since a single dark
    // pixel inside a letter is not what the letter is read by. A 3px window
    // is about a stroke of body text at this size.
    //
    // 3px is the assumption worth knowing about, because the answer moves
    // with it and the window is body text's: at 2px this pair reads p05 4.50
    // and at 1px 4.36. So what is asserted here covers the 14-16px text the
    // pair is tuned for and not --text-meta at 10px, whose strokes are
    // nearer a pixel. That is a real limit rather than a hidden one, and a
    // milder one than it was — the tile this replaces measured 3.14 at 1px
    // against this one's 4.36 — but it is still not a licence to raise
    // either opacity until the 3px figure alone complains.
    //
    // And measured as a distribution of *ratios* rather than at some quantile
    // of the veil, which is the only way to get the pairing right. More ink
    // over dark text darkens the text and so *raises* its contrast against a
    // lighter surface — so the heaviest veil is the text's best case and the
    // surface's worst, and taking one quantile for both silently picks the
    // favourable tail on one side. Worse, text and the surface under it are
    // in the same place and see the same page grain, so a worst case built
    // from each one's own quantile is a pairing that never occurs. Both come
    // off the same position on the tile instead, and the assertion is on the
    // 5th percentile of what that produces: 95% of stroke positions clear AA.
    //
    // A panel takes two passes and the page one. The coverless card and the
    // activity panel each print their own `riso-grain`, so a panel is veiled
    // twice — but only on the surface: that layer sits at `-z-10`, behind the
    // content, and never prints over a glyph, where body::before is fixed
    // above every layer and prints over both. --background is the page
    // itself and takes one pass on each side.
    //
    // The panel opacities are read off the components rather than restated
    // here, because the whole failure mode is the two drifting: they were
    // retuned in the same commit that retuned body::before, and a guard
    // holding a copy of the old pair would not have noticed. The heaviest of
    // them and not all — they are alternatives, one per kind of panel, not a
    // stack.
    const tilePixels = grainTile(grainMask())
    const page = { opacity: PAGE, offset: [0, 0] as [number, number] }
    const pageField = grainStrokeField(tilePixels, [page], 3)

    // The panel's layer against the page's at a spread of relative
    // alignments, worst one wins. The page's layer is fixed to the viewport
    // and a panel's is anchored to the panel, so the offset between them is
    // whatever the layout produces and every one of these is reachable. Near
    // register is the bad case — the two speckles correlate and the darkest
    // windows get darker — which is why (0,0), (1,0) and (2,2) are in here
    // and not just a scatter of coprime-looking numbers.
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

    // The colour the veil is actually printed in, which since VEN-1043 is
    // --ink-default and not whatever the viewer picked. That makes this the
    // worst case rather than an approximation of it: a chosen ink is held to
    // contrast with the paper (theme/theme.ts), so no ink a viewer can pick
    // lays down a heavier veil than the default one does.
    for (const mode of ['light', 'dark'] as const) {
      const ink = cssToken('ink-default', mode)
      for (const surface of SURFACES) {
        // --background is the page itself: one layer on each side, so there
        // is no second alignment to sweep.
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
    // page rather than on the screen, and repaints every frame.
    expect(rule).toContain('inset: 0')
    // And it comes off a printed page, where the paper supplies its own.
    expect(css).toMatch(/@media print \{\s*body::before \{\s*display: none;/)
  })
})

describe('the theme greys', () => {
  // The tokens that are allowed to state a colour outright: the two sources,
  // and the colours that are not greys at all. Everything else has to be a
  // mix, which is the whole of "one source colour, everything a shade of it".
  const ANCHORS = new Set([
    'paper',
    'paper-raised',
    // The ink itself, which --foreground is now an alias of rather than a
    // literal — so `foreground` is no longer on this list and is held to the
    // same derivation rule as every grey below it.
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
    // Dark mode's print paper is the one surface that deliberately does not
    // invert — see the test for it below.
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
        // Either a mix of the ink or an alias of something that is one. A
        // token spelled `var(--paper)` is fine: the paper is a source.
        expect(source, `--${name}`).toMatch(/^(color-mix\(|var\(--)/)
      }
    })
  }

  it('moves every grey when the ink moves, in one declaration', () => {
    // The point of the restructure. The picker sets --ink and nothing else
    // (src/lib/theme/theme.ts), so every grey has to fall out of that — the
    // block used to restate fourteen tokens by hand and still left the panel
    // greys neutral, so a chosen ink gave coloured text on grey panels.
    const block = stylesSource().match(
      /:root\[data-ink\] \{([\s\S]*?)\n\}/,
    )?.[1]
    expect(block, 'the chosen-ink block').toBeDefined()
    const declared = [...(block ?? '').matchAll(/--([\w-]+):/g)].map(
      (m) => m[1],
    )
    expect(declared).toEqual(['foreground'])

    // And the greys that have to follow really are written against it, so
    // the single declaration above actually reaches them.
    for (const name of ['card', 'popover', 'secondary', 'muted-foreground']) {
      expect(cssTokenSource(name), `--${name}`).toContain('var(--foreground)')
    }
  })

  it('keeps dark mode readable on the same mixes', () => {
    // Dark mode now shares every percentage with light mode rather than
    // restating the greys, so the contrast it used to assert by having its
    // own literals has to be asserted here instead.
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
    // Panels separate from the paper without becoming a second background,
    // the same narrow band light mode holds to.
    expect(
      contrast(cssToken('card', 'dark'), cssToken('background', 'dark')),
    ).toBeLessThan(1.3)
    expect(cssToken('card', 'dark')).not.toBe(cssToken('background', 'dark'))
  })

  it('reproduces the sampled palette the frames were read off', () => {
    // The mixes are a restatement of VEN-1030's sampled values, not a new
    // palette — so they are held to the hexes they replaced, to within the
    // rounding a percentage can land on. Without this the derivation is free
    // to quietly redesign the theme.
    //
    // --muted-foreground is deliberately not in here, and never could be: it
    // is the one grey chosen by contrast rather than by sampling. The frames
    // draw it at #7b7b7b, VEN-1030 already darkened that to clear AA on the
    // card, and VEN-1038 darkened it again to keep clearing AA through the
    // grain. What governs it is the veiled-contrast test above, not a hex.
    // --verified is out for the same reason (see its note in styles.css).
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
      // Lightness is held tight, because that is what a palette *is*: a grey
      // one step off its neighbour changes the page, a grey a shade warmer
      // than its neighbour does not.
      expect(Math.abs(luminance(got) - luminance(sampled)), where).toBeLessThan(
        0.02,
      )
      // Hue is held loosely, and deliberately. The frames sample these greys
      // perfectly neutral; the ink they are now mixed from is warm (#1c1c17
      // is five levels short of neutral on blue), so a shade of it cannot be
      // neutral and should not be. The drift lands on blue, in proportion to
      // how much ink the mix carries — under a level on --card at 6%, five on
      // --muted-foreground at 65%. That warmth is the point of deriving them.
      const channels = (hex: string) =>
        [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
      const drift = channels(got).map((v, i) =>
        Math.abs(v - channels(sampled)[i]),
      )
      expect(Math.max(...drift), where).toBeLessThanOrEqual(6)
    }
  })

  it('keeps the ink printed over a photograph light in both modes', () => {
    // --print-paper is the inverted header on a revealed cover and the
    // outline of a FOLLOW pill on one. It is the single paper that must not
    // follow dark mode: the dark paper there would print near-black text on
    // a photograph.
    for (const mode of ['light', 'dark'] as const) {
      expect(
        luminance(cssToken('print-paper', mode)),
        `--print-paper in ${mode} mode`,
      ).toBeGreaterThan(0.8)
    }
  })
})

describe('the type scale', () => {
  // The four type steps are bound variables on the design node, so unlike
  // the colours they are exact rather than measured. These assert the three
  // that needed tokens of their own — the other lands on Tailwind's stock
  // `text-base` and is checked at its call sites.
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
    // Figma letterSpacing is a percentage of the size: 2 on the 10px step
    // is 0.2px. Read as a flat 0.08em this line set ~4x loose, which is the
    // kind of drift that survives a screenshot review.
    expect(
      css.match(/--text-meta--letter-spacing:\s*([^;]+);/)?.[1]?.trim(),
    ).toBe('0.02em')
  })

  it('never sets a heading larger than the hero', () => {
    // The day headings ("Today", "This week") were at text-4xl/sm:text-5xl
    // — 36/48px against a 40px hero, so the page's largest type was a
    // section label. The design sets them at 24px alongside the rail
    // headings. Guarding the ordering rather than the literal class, since
    // the failure is "a heading outgrew the hero", not "someone edited a
    // className".
    //
    // Comments stripped first, for the reason `cssToken` strips them: the
    // note explaining this change names the class it moved away from, and a
    // raw scan reads the explanation as the code.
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
    // A @font-face pointing at a file that is not in public/ fails silently:
    // the browser just uses the fallback, and the page still looks like a
    // page. The design is the typeface, so that is worth an assertion.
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
    // Tailwind's `font-medium` is 500, and the release has no 500 face. A
    // weight with no face is not an error anywhere — the browser picks the
    // nearest and the page still renders, so `font-medium` and the body
    // text come out byte-identical and nobody notices. Each declared range
    // is expanded so the gap shows up here instead.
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
    // The release names its faces 60/90/130/150 — the designer's own grades,
    // not CSS weights. Mapping them by eye would give the browser a weight
    // the font does not claim, and synthetic bolding on top of a real bold
    // is the kind of thing that only shows up on one platform.
    const faces = [...css.matchAll(/@font-face\s*\{([^}]+)\}/g)].map(
      (m) => m[1],
    )
    expect(faces.length).toBeGreaterThan(0)
    for (const face of faces) {
      const file = face.match(/url\('\/fonts\/([^']+)'\)/)?.[1]
      const weights = face.match(new RegExp(FONT_WEIGHT.source))
      expect(weights, face).not.toBeNull()
      // The upper bound of a range is the weight the face really is; the
      // lower bound is the gap it is being asked to cover.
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
    // The free release carries 164 glyphs and has no å Å æ Æ ß, so Nordic
    // venue names *will* render one letter from the fallback family. Which
    // family that is decides whether that reads as a slightly-off letter or
    // as a different typeface mid-word.
    const sans = css.match(/--font-sans:\s*([^;]+);/)?.[1] ?? ''
    expect(sans.startsWith("'Authentic Sans'")).toBe(true)
    expect(sans).toMatch(/Helvetica|Arial/)
    // `sans-serif` itself contains "serif", so match named serif families
    // rather than the substring.
    expect(sans).not.toMatch(/ui-serif|Georgia|Times|Cambria/)
  })
})
