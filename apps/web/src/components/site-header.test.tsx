import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { BRAND_NAME, BRAND_SHORT_NAME } from '#/lib/brand'
import type { SessionUser } from '@onandon/contracts'
import type { ComponentProps, ReactNode } from 'react'

// Every link the header rendered, in order, as the router was asked for it.
// `search` is not observable in the markup — the mock drops it, and the real
// Link encodes it into the href — so the one assertion about it reads the
// props instead.
const mocks = vi.hoisted(() => ({
  links: [] as Array<{ to: string; search?: unknown }>,
  // What the one selector in here reads. Mutable so a case can render the
  // header on the page the sign-in button has an opinion about.
  pathname: '/',
}))

// The header is router primitives plus a server function, and both throw
// outside their providers. Anchors stand in for the links: children and
// className come through verbatim, which is all these tests read. The
// router's own props are pulled out of the spread rather than landing on the
// <a> as unknown attributes.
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
  // Through the real selector, so a case that swaps the pathname exercises the
  // same expression the component holds rather than a boolean a test decided.
  useRouterState: ({
    select,
  }: {
    select: (state: { location: { pathname: string } }) => unknown
  }) => select({ location: { pathname: mocks.pathname } }),
}))
vi.mock('#/lib/auth/functions', () => ({ logout: () => Promise.resolve() }))
vi.mock('#/components/city-filter', () => ({ CityFilter: () => null }))

const { SiteHeader } = await import('./site-header')
const { ComposeProvider } = await import('./compose-provider')

// The brand sits in the first `href="/"` anchor — ahead of the For You tab,
// which points at the same route. Matched non-greedily so the capture stops
// at that anchor's own closing tag.
function brandLink(html: string): string {
  const match = html.match(/<a href="\/"[^>]*>([\s\S]*?)<\/a>/)
  if (!match) throw new Error('no brand link in the header')
  return match[1]
}

// That same anchor's opening tag, for the assertions about how the wordmark
// is set rather than what it says.
function brandTag(html: string): string {
  const match = html.match(/<a href="\/"[^>]*>/)
  if (!match) throw new Error('no brand link in the header')
  return match[0]
}

// Tags out, then the handful of entities React writes, so this compares what
// a viewer reads rather than how it is encoded. All five rather than only the
// one a given name needs: an un-escaper that knows a single character is how
// the next one gets missed.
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

// The wordmark is two spans, one hidden at any given width. Returned with the
// class that hides each, since which one a phone reads is the point.
function wordmarks(html: string): Array<{ className: string; words: string }> {
  return [
    ...brandLink(html).matchAll(/<span class="([^"]*)">([^<]*)<\/span>/g),
  ].map((match) => ({ className: match[1], words: text(match[2]) }))
}

describe('site header brand', () => {
  const html = renderToStaticMarkup(<SiteHeader user={null} />)

  it('titles the app with the shared product name', () => {
    expect(wordmarks(html).map((mark) => mark.words)).toEqual([
      BRAND_SHORT_NAME,
      BRAND_NAME,
    ])
  })

  it('carries the short name on a phone and the full one above sm', () => {
    // The full name wraps to two lines in the bar below sm, so exactly one of
    // the two is visible at any width — and the narrow one is the short name.
    expect(wordmarks(html).map((mark) => mark.className)).toEqual([
      'sm:hidden',
      'hidden sm:inline',
    ])
  })

  it('un-escapes what React escaped rather than matching the markup', () => {
    // The negative control for the helper above: without the entity pass it
    // still "passes" for every name without punctuation. Deliberately not the
    // product name — a copy parked in a test file is the one brand.test.ts's
    // scan cannot see.
    expect(text('<span>a &amp; b</span>')).toBe('a & b')
    expect(text('<p>&lt;tag&gt; &quot;quoted&quot; &#x27;apos&#x27;</p>')).toBe(
      '<tag> "quoted" \'apos\'',
    )
  })

  it('says nothing about the old name anywhere in the bar', () => {
    expect(html).not.toMatch(/atoll/i)
  })

  it('puts the site mark in the brand link', () => {
    expect(brandLink(html)).toMatch(/<svg[\s\S]*<\/svg>/)
  })

  it('hides the mark from a screen reader', () => {
    // Otherwise the link is announced twice over — once for the artwork and
    // once for the words it already stands for. The words are the label.
    const svg = brandLink(html).match(/<svg[^>]*>/)?.[0] ?? ''
    expect(svg).toContain('aria-hidden="true"')
  })

  it('sets the wordmark on the design’s 16px step', () => {
    // VEN-1046: the title drops to the scale's `text-md`, which this theme
    // spells `text-base` — 24px (`text-lg` here) read too loud in the bar.
    expect(brandTag(html)).toContain('text-base')
    expect(brandTag(html)).not.toContain('text-lg')
  })

  // VEN-1101: it used to carry `returnTo: location.href`, so signing in came
  // back to whatever page the button was pressed on — and for the commonest
  // signed-out visitor that is /events, the search page, which the landing
  // gate sent them to. Where a sign-in belongs is signInLanding's answer and
  // the login page asks it on submit; a button on every page has no business
  // having an opinion.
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
    // The page the old behaviour stranded them on, and an event page, where
    // the only sign-in affordance is this button.
    expect(signInLink('/events').search).toBeUndefined()
    expect(signInLink('/events/did:plc:abc/3k').search).toBeUndefined()
  })

  it('comes back to onboarding when that is where it was pressed', () => {
    // /welcome writes each pick as it is made, so a viewer who answered step 1
    // reads as set up to signInLanding — without this they would land on For
    // You with steps 2 and 3 skipped, from a button sitting right above a card
    // on that page promising they will come straight back.
    expect(signInLink('/welcome').search).toEqual({ returnTo: '/welcome' })
  })

  it('draws the mark in the header text colour', () => {
    // A fixed fill would stay put if the surface ever changes; the wordmark
    // beside it already follows `text-foreground`, and the mark has to move
    // with it rather than drift to a second shade of white.
    expect(brandLink(html)).toContain('currentColor')
  })
})

// VEN-1143: the plus began as a button beside the account menu. It is one of
// the nav row's items now — the row's spacing, the row's colours, and no
// chrome of its own.
describe('the compose plus', () => {
  const USER: SessionUser = {
    did: 'did:plc:author',
    handle: 'author.example',
    displayName: 'Author',
  }
  const PLUS = 'aria-label="Add an event"'

  // The account menu beside the row reads the query client, so the signed-in
  // render needs one. A real client rather than a mocked hook: nothing here
  // asks it a question.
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
    // Nothing follows it: Search is the last destination, and the plus is last
    // of all.
    expect(row.slice(row.indexOf(PLUS))).not.toContain('<a ')
    expect(row.indexOf(PLUS)).toBeGreaterThan(row.indexOf('href="/events"'))
  })

  it('is not in the row at all for a signed-out visitor', () => {
    // Composing writes the viewer's own repo, so there is nothing to press.
    expect(navRow(null)).not.toContain(PLUS)
  })

  it('wears no button chrome', () => {
    // The whole of the ask: a bare glyph among the labels. `bg-` would be a
    // filled button and `border` an outlined one — the two shapes it had.
    const tag = navRow(USER).match(new RegExp(`<button[^>]*${PLUS}[^>]*>`))?.[0]
    expect(tag).toBeDefined()
    expect(tag).not.toMatch(/\bbg-|\bborder\b|\brounded/)
  })
})
