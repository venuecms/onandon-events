import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { TAG_CHIP_CLASSES, VENUE_ACCENT_CLASSES } from '#/lib/display'
import { COLUMN_TITLE, EVENT_CARD_SURFACE } from '#/lib/layout'
import { contrast, cssToken, luminance, stylesSource } from '#/test/theme'

// VEN-1030 turned the app over from the near-black App View v0 theme to the
// Riso-Style one: paper, ink, and a palette of deep riso inks for the chips.
// An inversion like that is where contrast quietly dies — every colour that
// was chosen to sit on #131c1c is now sitting on #fafafa — so the things
// worth holding are the ones no screenshot review would catch.

const PUBLIC = resolve(__dirname, '../../public')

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
    for (const surface of ['background', 'card', 'muted', 'popover']) {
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

  it('keeps the verified tick visible as a mark, not just as a colour', () => {
    // A tick is a graphical object that carries meaning, so WCAG 1.4.11 is
    // the bar, not the 4.5:1 for text. The colour the frames draw (#3fadd8)
    // is 2.46:1 on the paper and clears it on nothing — this is the one
    // token in the theme deliberately darker than what was sampled, and
    // this is why (VEN-1032).
    //
    // Every surface a venue name lands on, not just the paper: the tick
    // rides the card's header block, the follow rail's panel, and the venue
    // page heading.
    const verified = cssToken('verified')
    for (const surface of ['background', 'card', 'muted', 'popover']) {
      expect(
        contrast(verified, cssToken(surface)),
        `verified on --${surface}`,
      ).toBeGreaterThanOrEqual(3)
    }
    // And the check knocked out of the disc — VerifiedTick strokes it in
    // --background, so a token pair that converged would leave a plain blue
    // dot with no tick in it.
    expect(
      contrast(cssToken('background'), verified),
      'the check against its own disc',
    ).toBeGreaterThanOrEqual(3)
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
