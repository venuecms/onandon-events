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
const { ComposeProvider } = await import('./compose-provider')

const PLUS = 'title="Add an event"'

// Through the provider, because that is where the plus gets the dialog to
// open: one for the app, so a draft survives the breakpoint the rows swap at.
function bar(signedIn: boolean): string {
  return renderToStaticMarkup(
    <ComposeProvider>
      <MobileNav signedIn={signedIn} />
    </ComposeProvider>,
  )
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
    // failed to render.
    expect(bar(true)).toContain('>Add<')
  })

  // WCAG 2.5.3: an aria-label here would override the visible word with a
  // sentence that does not contain it in every locale, so someone speaking the
  // word they can see would miss the control. The glyph-only copy in the
  // header is the one that needs the label — site-header.test.tsx holds that.
  it('lets the visible word be the plus’s accessible name', () => {
    const html = bar(true)
    expect(html).not.toContain('aria-label="Add an event"')
    expect(html).toContain('title="Add an event"')
  })
})
