import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { cssToken } from '#/test/theme'
import { VenueMark } from './venue-mark'

// The mark is drawn twice — once here for the header, once in
// public/favicon.svg for the tab strip — because the two need different ink
// (`currentColor` inside the app, a stated colour that flips with the tab
// strip outside it) and a favicon cannot inherit anything. Nothing else
// about them differs, and the geometry is a 1.5KB path nobody will diff by
// eye: without this, the next revision of the artwork updates one copy and
// the tab quietly stops matching the header.
const FAVICON = resolve(__dirname, '../../public/favicon.svg')

/** The `d` of the single path each copy draws. */
function geometry(svg: string): string {
  const matches = [...svg.matchAll(/\sd="([^"]+)"/g)]
  // One path, so a second would mean the two files have diverged in shape
  // rather than in ink — exactly what this suite is here to notice.
  expect(matches).toHaveLength(1)
  return matches[0][1]
}

describe('the Venue mark', () => {
  const rendered = renderToStaticMarkup(<VenueMark className="size-6" />)

  it('draws the same rings as the favicon', () => {
    expect(geometry(rendered)).toBe(geometry(readFileSync(FAVICON, 'utf8')))
  })

  it('takes the colour of whatever it sits in', () => {
    expect(rendered).toContain('currentColor')
  })

  it('states its ink in the favicon, where there is nothing to inherit', () => {
    const favicon = readFileSync(FAVICON, 'utf8')
    expect(favicon).not.toContain('currentColor')
    // Both ends of the tab strip: a browser in either scheme gets a mark it
    // can actually see. The app's own ink on a light strip, the app's own
    // paper on a dark one — read off the theme, because the favicon is one
    // of the four places that restate a token and have to move with it.
    // --ink-default and not --foreground, the same colour today: a committed
    // SVG cannot follow a chosen ink, so the default is what it copies.
    expect(favicon).toMatch(
      new RegExp(`path\\s*\\{\\s*fill:\\s*${cssToken('ink-default')}\\s*\\}`),
    )
    expect(favicon).toMatch(
      new RegExp(
        `@media\\s*\\(prefers-color-scheme:\\s*dark\\)[\\s\\S]*${cssToken('background')}`,
      ),
    )
  })

  it('is sized by its caller, not by itself', () => {
    // An svg with only a viewBox fills its box; a width/height here would
    // quietly win over the `size-*` class every caller passes.
    const open = rendered.match(/<svg[^>]*>/)?.[0] ?? ''
    expect(open).not.toMatch(/\s(width|height)=/)
    expect(open).toContain('size-6')
  })
})
