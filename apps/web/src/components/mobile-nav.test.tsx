import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { BOTTOM_NAV } from '#/lib/nav/items'
import type { ComponentProps, ReactNode } from 'react'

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

  it('gives every cell a column of its own', () => {
    expect(bar(true)).toContain(
      `grid-template-columns:repeat(${BOTTOM_NAV.length + 1}, minmax(0, 1fr))`,
    )
    expect(bar(false)).toContain(
      `grid-template-columns:repeat(${BOTTOM_NAV.length}, minmax(0, 1fr))`,
    )
  })

  it('labels the plus like the tabs beside it', () => {
    expect(bar(true)).toContain('>Add<')
  })

  it('lets the visible word be the plus’s accessible name', () => {
    const html = bar(true)
    expect(html).not.toContain('aria-label="Add an event"')
    expect(html).toContain('title="Add an event"')
  })
})
