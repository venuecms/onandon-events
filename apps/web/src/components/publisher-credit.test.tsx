import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { eventVenueLine } from '#/lib/venues/profile'
import type { ComponentProps, ReactNode } from 'react'

// The credit's only router dependency is the Link it renders the account as,
// and a Link outside a RouterProvider throws on its first hook. An anchor
// stands in, exactly as event-card.test.tsx does it: `to`/`params` are the
// router's own props, so they are rebuilt into an href here rather than
// landing on the <a> as unknown attributes.
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    params,
    ...rest
  }: {
    to: string
    params?: { did: string }
  } & ComponentProps<'a'>): ReactNode => (
    <a
      href={params ? to.replace('$did', encodeURIComponent(params.did)) : to}
      {...rest}
    />
  ),
}))

const { PublisherCredit } = await import('./publisher-credit')

// VEN-1055: the credit used to read "Event listed by VenueCMS" on an event
// FRIM had listed, because a VenueCMS site with no atproto account of its own
// publishes through the shared venuecms.com identity — so the site that
// actually listed the event was named nowhere on the page.
//
// Rendered rather than source-scanned, which is what the component exists
// for: the three things worth holding here — what the sentence *reads*, how
// far the link reaches, and whether the glyph promises a destination — are
// all facts about markup, and two of them (the spacing, the link's extent)
// are invisible to a scan of the JSX.

const DID = 'did:plc:x7vdfeqeumaaa7t6baawarpv'

/** The sentence as a reader copies it, with the tags taken out. */
function text(html: string): string {
  return html.replace(/<[^>]*>/g, '').replace(/&#x27;/g, "'")
}

/** The one anchor's text, or null when the credit renders none. */
function linkText(html: string): string | null {
  return /<a\b[^>]*>(.*?)<\/a>/.exec(html)?.[1] ?? null
}

describe('the publisher credit', () => {
  it('reads "listed by <venue> via <account>"', () => {
    const html = renderToStaticMarkup(
      <PublisherCredit did={DID} venue={eventVenueLine('FRIM', 'VenueCMS')} />,
    )
    // Real spaces, not a flex `gap`: a row of gapped items reads
    // "Event listed byFRIMviaVenueCMS" to a copy and to find-in-page.
    expect(text(html)).toBe('Event listed by FRIM via VenueCMS')
  })

  // The VEN-844 rule: /venues/$did is the *publishing repo's* page, and the
  // repo may be an aggregator carrying many venues' events — so link text
  // naming one of them would point a name at a page about something else.
  it('links the account, never the venue credited beside it', () => {
    const html = renderToStaticMarkup(
      <PublisherCredit did={DID} venue={eventVenueLine('FRIM', 'VenueCMS')} />,
    )
    expect(linkText(html)).toBe('VenueCMS')
    expect(html).toContain(`href="/venues/${encodeURIComponent(DID)}"`)
  })

  // A venue with its own atproto account is one name, not two — eventVenueLine
  // collapses it, and the sentence must not come out "by Fylkingen via
  // Fylkingen" or with a stray "via".
  it('names one publisher once when the account is the venue', () => {
    const html = renderToStaticMarkup(
      <PublisherCredit
        did={DID}
        venue={eventVenueLine('Fylkingen', 'Fylkingen')}
      />,
    )
    expect(text(html)).toBe('Event listed by Fylkingen')
    expect(linkText(html)).toBe('Fylkingen')
  })

  // The appview cannot resolve every repo, and a bare DID is not a label. The
  // sidecar's venue is then the only name the page has — gated on the account
  // alone, this fell back to "Venue page" and dropped "FRIM" entirely.
  it('still credits the venue when the account has no label', () => {
    const html = renderToStaticMarkup(
      <PublisherCredit did={DID} venue={eventVenueLine('FRIM', null)} />,
    )
    expect(text(html)).toBe('Event listed by FRIM')
  })

  it('shows no outbound glyph when the sentence leads nowhere', () => {
    // That last state is the one with no link in it at all. An outbound mark
    // in front of inert text promises a destination the row has not got.
    const credited = renderToStaticMarkup(
      <PublisherCredit did={DID} venue={eventVenueLine('FRIM', null)} />,
    )
    expect(linkText(credited)).toBeNull()
    expect(credited).not.toContain('<svg')
    // Every other state has one, and keeps the glyph.
    for (const venue of [
      eventVenueLine('FRIM', 'VenueCMS'),
      eventVenueLine(undefined, 'VenueCMS'),
      eventVenueLine(undefined, null),
    ]) {
      const html = renderToStaticMarkup(
        <PublisherCredit did={DID} venue={venue} />,
      )
      expect(html, text(html)).toContain('<svg')
      expect(linkText(html)).not.toBeNull()
    }
  })

  it('names its destination when it knows neither name', () => {
    const html = renderToStaticMarkup(
      <PublisherCredit did={DID} venue={eventVenueLine(undefined, null)} />,
    )
    expect(text(html)).toBe('Venue page')
  })

  // The venue route 404s a DID that fails the shared charset gate, so there
  // is no destination for the credit to disagree with — and the page's "All
  // events from …" column is gated the same way.
  it('renders nothing for a DID the venue route will not take', () => {
    const html = renderToStaticMarkup(
      <PublisherCredit
        did="did:web:example.com%2Fvenue"
        venue={eventVenueLine('FRIM', 'VenueCMS')}
      />,
    )
    expect(html).toBe('')
  })

  // Both names come off a record or a profile with no cap, and this sits in
  // the control row's flex line — an unbreakable token is also its minimum
  // width (VEN-990).
  it('can break names written without spaces', () => {
    const html = renderToStaticMarkup(
      <PublisherCredit
        did={DID}
        venue={eventVenueLine('F'.repeat(200), 'V'.repeat(200))}
      />,
    )
    expect(html).toContain('wrap-anywhere')
  })
})
