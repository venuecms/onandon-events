import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { BRAND_NAME_WITHOUT_COMPANY, COMPANY_NAME } from '#/lib/brand'
import type { SessionUser } from '@onandon/events-contracts'
import type { ComponentProps, ReactNode } from 'react'

const mocks = vi.hoisted(() => ({
  links: [] as Array<{ to: string; search?: unknown }>,
  pathname: '/',
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    search,
    activeOptions: _activeOptions,
    activeProps: _activeProps,
    ...rest
  }: {
    to: string
    search?: unknown
    activeOptions?: unknown
    activeProps?: unknown
  } & ComponentProps<'a'>): ReactNode => {
    mocks.links.push({ to, search })
    return <a href={to} {...rest} />
  },
  useRouter: () => ({ invalidate: () => Promise.resolve() }),
  useRouterState: ({
    select,
  }: {
    select: (state: { location: { pathname: string } }) => unknown
  }) => select({ location: { pathname: mocks.pathname } }),
}))
vi.mock('#/lib/auth/api', () => ({ logout: () => Promise.resolve() }))
vi.mock('#/components/city-filter', () => ({ CityFilter: () => null }))

const { SiteHeader } = await import('./site-header')
const { ComposeProvider } = await import('./compose-provider')

function brandLink(html: string): string {
  const match = html.match(/<a href="\/"[^>]*>([\s\S]*?)<\/a>/)
  if (!match) throw new Error('no brand link in the header')
  return match[1]
}

function brandTag(html: string): string {
  const match = html.match(/<a href="\/"[^>]*>/)
  if (!match) throw new Error('no brand link in the header')
  return match[0]
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#x27': "'",
}

function text(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#x27);/g, (_, name: string) => ENTITIES[name])
    .trim()
}

describe('site header brand', () => {
  const html = renderToStaticMarkup(<SiteHeader user={null} />)

  it('writes the part of the shared name the logo does not carry', () => {
    expect(text(brandLink(html))).toBe(BRAND_NAME_WITHOUT_COMPANY)
    expect(text(brandLink(html))).not.toContain(COMPANY_NAME)
  })

  it('leaves the company to the logo, which still names it to a reader', () => {
    const alt = brandLink(html).match(/<img[^>]*\balt="([^"]*)"/)?.[1]
    expect(alt).toBe(COMPANY_NAME)
  })

  it('says it at every width', () => {
    expect(brandLink(html).replace(/<img[^>]*>/g, '')).not.toContain('<')
    expect(brandTag(html)).not.toMatch(/\bhidden\b/)
  })

  it('un-escapes what React escaped rather than matching the markup', () => {
    expect(text('<span>a &amp; b</span>')).toBe('a & b')
    expect(text('<p>&lt;tag&gt; &quot;quoted&quot; &#x27;apos&#x27;</p>')).toBe(
      '<tag> "quoted" \'apos\'',
    )
  })

  it('says nothing about the old name anywhere in the bar', () => {
    expect(html).not.toMatch(/atoll/i)
  })

  it('sets the wordmark on the design’s 16px step', () => {
    expect(brandTag(html)).toContain('text-base')
    expect(brandTag(html)).not.toContain('text-lg')
  })

  function signInLink(pathname: string): { to: string; search?: unknown } {
    mocks.links.length = 0
    mocks.pathname = pathname
    renderToStaticMarkup(<SiteHeader user={null} />)
    const login = mocks.links.filter((link) => link.to === '/login')
    expect(login, `one sign-in link on ${pathname}`).toHaveLength(1)
    return login[0]
  }

  it('sends the viewer to sign in with no destination of its own', () => {
    expect(signInLink('/').search).toBeUndefined()
    expect(signInLink('/events').search).toBeUndefined()
    expect(signInLink('/events/did:plc:abc/3k').search).toBeUndefined()
  })

  it('comes back to onboarding when that is where it was pressed', () => {
    expect(signInLink('/welcome').search).toEqual({ returnTo: '/welcome' })
  })
})

describe('the compose plus', () => {
  const USER: SessionUser = {
    did: 'did:plc:author',
    handle: 'author.example',
    displayName: 'Author',
  }
  const PLUS = 'aria-label="Add an event"'

  function navRow(user: SessionUser | null): string {
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <ComposeProvider>
          <SiteHeader user={user} />
        </ComposeProvider>
      </QueryClientProvider>,
    )
    const match = html.match(/<nav[^>]*>([\s\S]*?)<\/nav>/)
    if (!match) throw new Error('no nav row in the header')
    return match[1]
  }

  it('sits in the nav row, after the last tab', () => {
    const row = navRow(USER)
    expect(row).toContain(PLUS)
    expect(row.slice(row.indexOf(PLUS))).not.toContain('<a ')
    expect(row.indexOf(PLUS)).toBeGreaterThan(row.indexOf('href="/events"'))
  })

  it('is not in the row at all for a signed-out visitor', () => {
    expect(navRow(null)).not.toContain(PLUS)
  })

  it('wears no button chrome', () => {
    const tag = navRow(USER).match(new RegExp(`<button[^>]*${PLUS}[^>]*>`))?.[0]
    expect(tag).toBeDefined()
    expect(tag).not.toMatch(/\bbg-|\bborder\b|\brounded/)
  })
})
