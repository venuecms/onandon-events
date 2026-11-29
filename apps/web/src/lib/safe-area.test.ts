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

const SOURCES = sourceFiles().map((path) => ({ path, source: parse(path) }))

const KNOWN = new Map([
  ['SAFE_AREA_BOTTOM', SAFE_AREA_BOTTOM],
  ['SAFE_AREA_INLINE', SAFE_AREA_INLINE],
  ['BOTTOM_NAV_CLEARANCE', BOTTOM_NAV_CLEARANCE],
])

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

// Whole-class match, so `pb-24` does not match `lg:pb-24`.
function hasClass(classes: string, name: string): boolean {
  return classes.split(/\s+/).includes(name)
}

describe('the document covers the display', () => {
  it('asks for the viewport that reaches the bottom edge', () => {
    expect(VIEWPORT_CONTENT).toMatch(/(^|,\s*)viewport-fit=cover(\s*,|$)/)
  })

  it('still scales to the device, which cover does not imply', () => {
    expect(VIEWPORT_CONTENT).toContain('width=device-width')
    expect(VIEWPORT_CONTENT).toContain('initial-scale=1')
  })

  it('is what the root route actually declares', () => {
    // A second viewport literal in the head would silently win over the constant.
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
    expect(SAFE_AREA_BOTTOM).toContain('env(safe-area-inset-bottom)')
    expect(SAFE_AREA_INLINE).toContain('env(safe-area-inset-left)')
    expect(SAFE_AREA_INLINE).toContain('env(safe-area-inset-right)')
  })

  it('pads the bottom tab bar out of the home indicator', () => {
    const nav = classesOn('components/mobile-nav.tsx', 'nav')
    expect(nav).toContain('env(safe-area-inset-bottom)')
    expect(nav).toContain('env(safe-area-inset-left)')
    expect(nav).toContain('env(safe-area-inset-right)')
  })

  it('reserves the bar and its padding at the end of the page', () => {
    const [, reserved] =
      BOTTOM_NAV_CLEARANCE.match(
        /pb-\[calc\((\d+(?:\.\d+)?)rem_\+_env\(safe-area-inset-bottom\)\)\]/,
      ) ?? []
    expect(reserved, BOTTOM_NAV_CLEARANCE).toBeDefined()
    expect(Number(reserved)).toBeGreaterThanOrEqual(4)
    expect(BOTTOM_NAV_CLEARANCE).toContain('lg:pb-8')

    const footer = classesOn('routes/__root.tsx', 'footer')
    expect(footer).toContain('env(safe-area-inset-bottom)')
    expect(hasClass(footer, 'pb-24')).toBe(false)
  })

  it('leaves nothing else pinned to the bottom without the inset', () => {
    // Reads classes only: an overlay sized by script (Radix popper, clamped dialog)
    // can still end inside the inset band.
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
  // An arbitrary value that isn't a utility compiles to nothing, silently, so the
  // constants go through the real compiler.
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
    // `calc(6rem+env(…))` is invalid CSS and would be dropped.
    expect(css).toContain(
      'padding-bottom: calc(6rem + env(safe-area-inset-bottom));',
    )
  })

  it('leaves none of them generating nothing', async () => {
    const dud: string[] = []
    for (const candidate of candidates) {
      // One at a time: a shared build hides a candidate that matched nothing.
      if (!(await build([candidate])).includes('{')) dud.push(candidate)
    }
    expect(dud).toEqual([])
  })
})

describe('the page content stays out of the insets', () => {
  it('keeps a landscape notch off the header and the body text', () => {
    // Comments stripped first: one mentioning `body` would read as part of the next selector.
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
