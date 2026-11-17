import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { BOTTOM_NAV } from '#/lib/nav/items'
import type { ComponentProps, ReactNode } from 'react'

// Below lg this bar is the whole nav — the header's row hides there — so the
// compose plus has to be in it or there is no way to add an event on a phone.
// It is not a destination though, and BOTTOM_NAV is the model of where the
// tabs go (nav/items.test.ts owns that), so it rides beside the model rather
// than in it. What this file holds is that the cell exists and that the grid
// is wide enough for it.

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    search: _search,
    activeOptions: _activeOptions,
    ...rest
  }: {
    to: string
    search?: unknown
    activeOptions?: unknown
  } & ComponentProps<'a'>): ReactNode => <a href={to} {...rest} />,
  useRouter: () => ({ invalidate: () => Promise.resolve() }),
}))

const { MobileNav } = await import('./mobile-nav')

const PLUS = 'aria-label="Add an event"'

function bar(signedIn: boolean): string {
  return renderToStaticMarkup(<MobileNav signedIn={signedIn} />)
}

describe('the bottom tab bar', () => {
  it('ends with the compose plus for a signed-in viewer', () => {
    const html = bar(true)
    expect(html).toContain(PLUS)
    expect(html.slice(html.indexOf(PLUS))).not.toContain('<a ')
  })

  it('has no plus for a signed-out visitor', () => {
    expect(bar(false)).not.toContain(PLUS)
  })

  // The columns come from the rendered count, not from a literal class:
  // a cell the grid has no track for wraps onto a second row, and the
  // footer clears one row of bar.
  it('gives every cell a column of its own', () => {
    expect(bar(true)).toContain(
      `grid-template-columns:repeat(${BOTTOM_NAV.length + 1}, minmax(0, 1fr))`,
    )
    expect(bar(false)).toContain(
      `grid-template-columns:repeat(${BOTTOM_NAV.length}, minmax(0, 1fr))`,
    )
  })

  it('labels the plus like the tabs beside it', () => {
    // A lone glyph in a row of icon-over-word cells reads as a cell that
    // failed to render. The visible word is contained in the accessible name,
    // so the two never disagree about what the control is.
    expect(bar(true)).toMatch(new RegExp(`${PLUS}[^>]*>[\\s\\S]*?Add`))
  })
})
