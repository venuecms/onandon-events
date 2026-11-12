import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { compile } from 'tailwindcss'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import {
  BOTTOM_NAV_CLEARANCE,
  SAFE_AREA_BOTTOM,
  SAFE_AREA_INLINE,
  VIEWPORT_CONTENT,
} from './safe-area'
import {
  SRC,
  classNameOf,
  eachNode,
  parse,
  resolvedClasses,
  sourceFiles,
} from '#/test/source-scan'

// VEN-1079: on an iPhone the bottom tab bar stopped about a finger's width
// short of the screen's bottom edge, with a band of paper under it; the same
// build on Android sat on the edge. Neither the bar's classes nor the
// footer's clearance were wrong — the viewport was. Without
// `viewport-fit=cover` Safari lays a page out in a viewport that ends above
// the home-indicator strip and paints that strip with the page's own
// background, so `fixed bottom-0` resolves to the top of the band rather than
// to the bottom of the display. Android reports no inset, which is why one
// stylesheet produced two results.
//
// Covering the display is the half that cannot be tested from here and the
// half that hands the insets back to the page: a bar at the real bottom edge
// is under the home indicator unless it pads itself out, and the page's last
// block has to reserve the bar's height *plus* that padding or the bar covers
// the footer's last line. Those three facts have to hold together, so they
// are stated in one module and checked here. None of it is observable in
// jsdom and none of it can be emulated in headless Chrome either — CDP has no
// safe-area override — so what the guards hold is what the app declares.

/** Every source file's parse, shared by the scans below. */
const SOURCES = sourceFiles().map((path) => ({ path, source: parse(path) }))

/**
 * The imported constants, lent to `resolvedClasses` so a one-file walk can
 * see through `cn(…, SAFE_AREA_BOTTOM)` to the padding it stands for.
 */
const KNOWN = new Map([
  ['SAFE_AREA_BOTTOM', SAFE_AREA_BOTTOM],
  ['SAFE_AREA_INLINE', SAFE_AREA_INLINE],
  ['BOTTOM_NAV_CLEARANCE', BOTTOM_NAV_CLEARANCE],
])

/** The classes a named element in one file resolves to, as one string. */
function classesOn(path: string, tag: string): string {
  const source = parse(join(SRC, path))
  const found: string[] = []
  eachNode(source, (node) => {
    if (
      (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) ||
      node.tagName.getText() !== tag
    ) {
      return
    }
    const className = classNameOf(node)
    if (className) found.push(...resolvedClasses(source, className, KNOWN))
  })
  expect(found.length, `no <${tag} className> in ${path}`).toBeGreaterThan(0)
  return found.join(' ')
}

/** A whole-class-name test, so `pb-24` does not match `lg:pb-24`. */
function hasClass(classes: string, name: string): boolean {
  return classes.split(/\s+/).includes(name)
}

describe('the document covers the display', () => {
  it('asks for the viewport that reaches the bottom edge', () => {
    // The one value this whole issue turns on. Written out rather than
    // appended to a literal at the call site so the guard below can tell that
    // the document declares *this* string.
    expect(VIEWPORT_CONTENT).toMatch(/(^|,\s*)viewport-fit=cover(\s*,|$)/)
  })

  it('still scales to the device, which cover does not imply', () => {
    // `viewport-fit` only says where the viewport's edges are. Dropping
    // either of these would hand a phone the 980px desktop viewport, which
    // looks like a different bug entirely.
    expect(VIEWPORT_CONTENT).toContain('width=device-width')
    expect(VIEWPORT_CONTENT).toContain('initial-scale=1')
  })

  it('is what the root route actually declares', () => {
    // The head is the only place a viewport can be set, and a second literal
    // there would silently win over the constant — so the meta's `content`
    // has to *be* the constant, not a copy of it.
    const source = parse(join(SRC, 'routes/__root.tsx'))
    const contents: string[] = []
    eachNode(source, (node) => {
      if (!ts.isObjectLiteralExpression(node)) return
      const property = (name: string) =>
        node.properties.find(
          (p): p is ts.PropertyAssignment =>
            ts.isPropertyAssignment(p) && p.name.getText() === name,
        )
      const named = property('name')
      if (
        !named ||
        !ts.isStringLiteral(named.initializer) ||
        named.initializer.text !== 'viewport'
      ) {
        return
      }
      contents.push(property('content')?.initializer.getText() ?? 'absent')
    })
    expect(contents).toEqual(['VIEWPORT_CONTENT'])
  })
})

describe('chrome pinned to the display edge insets itself', () => {
  it('states the paddings as the insets, not as a guessed height', () => {
    // 34px is the home indicator on the phones that have one today and it is
    // not the number on the next ones. The env() values are the only ones
    // that are right on every device and also 0 on a device with no inset,
    // where a hard-coded padding would be a visible gap.
    expect(SAFE_AREA_BOTTOM).toContain('env(safe-area-inset-bottom)')
    expect(SAFE_AREA_INLINE).toContain('env(safe-area-inset-left)')
    expect(SAFE_AREA_INLINE).toContain('env(safe-area-inset-right)')
  })

  it('pads the bottom tab bar out of the home indicator', () => {
    // The bar is what sits on the edge now, so it is what the indicator
    // would otherwise cross — the Search and For You labels are the bottom
    // 10px of it.
    const nav = classesOn('components/mobile-nav.tsx', 'nav')
    expect(nav).toContain('env(safe-area-inset-bottom)')
    // Landscape, where the notch is on a side rather than the top: `inset-x-0`
    // on a covered viewport reaches under it, and the first tab's icon goes
    // with it.
    expect(nav).toContain('env(safe-area-inset-left)')
    expect(nav).toContain('env(safe-area-inset-right)')
  })

  it('reserves the bar and its padding at the end of the page', () => {
    // The footer's clearance was a flat `pb-24`, which was exactly the bar's
    // height when the bar had no padding of its own. Now that the bar is
    // taller by the inset, so is what the footer has to keep clear, or the
    // last line of the footer reads through the bar's backdrop blur.
    const [, reserved] =
      BOTTOM_NAV_CLEARANCE.match(
        /pb-\[calc\((\d+(?:\.\d+)?)rem_\+_env\(safe-area-inset-bottom\)\)\]/,
      ) ?? []
    expect(reserved, BOTTOM_NAV_CLEARANCE).toBeDefined()
    // One row of the bar measures ~48px: pt-2, a size-5 icon, gap-1, the
    // 10px label, pb-1. The reserve is the bar plus air, so anything under
    // 4rem means an edit has taken it below the thing it clears.
    expect(Number(reserved)).toBeGreaterThanOrEqual(4)
    // The bar is `lg:hidden`, so above lg there is nothing to clear and the
    // footer keeps its ordinary padding.
    expect(BOTTOM_NAV_CLEARANCE).toContain('lg:pb-8')

    const footer = classesOn('routes/__root.tsx', 'footer')
    expect(footer).toContain('env(safe-area-inset-bottom)')
    // The flat reserve, gone rather than left behind it: `py-8 pb-24
    // pb-[calc(…)]` is two padding-bottoms whose winner is Tailwind's sort
    // order, not the attribute's.
    expect(hasClass(footer, 'pb-24')).toBe(false)
  })

  it('leaves nothing else pinned to the bottom without the inset', () => {
    // The drift guard. A covered viewport is a property of the document, so
    // the next thing fixed to the bottom edge — a sheet, a toast, a cookie
    // bar — inherits this problem and will look correct in every browser
    // that reports no inset.
    //
    // It reads classes, so what it cannot see is an overlay positioned by
    // script against the same viewport: a dialog clamped to `max-h-[calc(100%
    // - 2rem)]`, or a Radix popper sized by `--radix-*-available-height`, can
    // still end inside the band. That is the indicator drawn over the last
    // row of a menu rather than a bar stranded above the screen edge, so it
    // is left where it is — named here so the next reader knows the scan's
    // edge rather than reading it as a promise it does not make.
    const pinned: string[] = []
    for (const { path, source } of SOURCES) {
      eachNode(source, (node) => {
        if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node))
          return
        const className = classNameOf(node)
        if (!className) return
        const classes = resolvedClasses(source, className, KNOWN).join(' ')
        if (!hasClass(classes, 'fixed') || !hasClass(classes, 'bottom-0'))
          return
        if (classes.includes('env(safe-area-inset-bottom)')) return
        pinned.push(
          `${path.slice(SRC.length + 1)}: <${node.tagName.getText()}>`,
        )
      })
    }
    expect(pinned).toEqual([])
  })
})

describe('the paddings are classes Tailwind actually emits', () => {
  // The hazard the string guards above cannot see: an arbitrary value that is
  // not a utility compiles to nothing at all, silently, and a class attribute
  // full of `pb-safe-bottom` reads exactly as correct as this does. So the
  // constants are run through the real compiler and the declarations are read
  // off the output.
  //
  // Against a stand-in theme rather than the app's styles.css, which pulls
  // two plugins and the fonts: what is being checked is that these candidates
  // are utilities and what they expand to, and `--spacing` is all they need
  // for that. (`env()` inside `calc()` is the reason this is worth running:
  // CSS requires whitespace around the `+`, so the literal has to carry
  // Tailwind's underscore — or depend on its operator normalization, which is
  // not something to find out about from a phone.)
  const THEME = '@theme { --spacing: 0.25rem; --breakpoint-lg: 64rem; }'
  const build = async (candidates: string[]) =>
    (await compile(`${THEME} @tailwind utilities;`)).build(candidates)

  const candidates = [
    SAFE_AREA_BOTTOM,
    SAFE_AREA_INLINE,
    BOTTOM_NAV_CLEARANCE,
  ].flatMap((classes) => classes.split(/\s+/))

  it('expands each one to the inset it names', async () => {
    const css = await build(candidates)
    expect(css).toContain('padding-bottom: env(safe-area-inset-bottom);')
    expect(css).toContain('padding-left: env(safe-area-inset-left);')
    expect(css).toContain('padding-right: env(safe-area-inset-right);')
    // Spaced, which is what makes it parse: `calc(6rem+env(…))` is invalid
    // CSS and the declaration would be dropped by the browser, taking the
    // whole footer clearance with it.
    expect(css).toContain(
      'padding-bottom: calc(6rem + env(safe-area-inset-bottom));',
    )
  })

  it('leaves none of them generating nothing', async () => {
    const dud: string[] = []
    for (const candidate of candidates) {
      // Compiled one at a time: the only signal a candidate matched no
      // utility is the absence of its own rule, which a shared build hides.
      if (!(await build([candidate])).includes('{')) dud.push(candidate)
    }
    expect(dud).toEqual([])
  })
})

describe('the page content stays out of the insets', () => {
  it('keeps a landscape notch off the header and the body text', () => {
    // The cost of covering the display: the sticky header, <main> and the
    // footer all run the full width of a viewport that now includes the
    // notch. One rule on body rather than a padding on each of the three,
    // and inline-only — the top inset is 0 both in a tab and in a standalone
    // window, where `apple-mobile-web-app-status-bar-style: default` keeps
    // the status bar opaque and above the web view (see pwa/manifest.ts); a
    // padding there would be a gap on every device.
    //
    // Comments stripped before the rules are read, as layout-overflow.test.ts
    // does for the same scan: a comment mentioning `body` would otherwise be
    // read as part of the following selector.
    const styles = readFileSync(join(SRC, 'styles.css'), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    )
    const insetting = [...styles.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(
      ([, selector, body]) =>
        /(^|[\s,])body([\s,:]|$)/.test(selector) &&
        /padding(?:-inline|-left|-right)?\s*:/.test(body) &&
        body.includes('env(safe-area-inset-left)') &&
        body.includes('env(safe-area-inset-right)'),
    )
    expect(insetting.length, 'no body rule insets the page').toBe(1)
  })
})
