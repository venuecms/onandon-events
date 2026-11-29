import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { eventVenueLine } from '#/lib/venues/profile'
import type { ComponentProps, ReactNode } from 'react'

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

const DID = 'did:plc:x7vdfeqeumaaa7t6baawarpv'

function text(html: string): string {
  return html.replace(/<[^>]*>/g, '').replace(/&#x27;/g, "'")
}

function linkText(html: string): string | null {
  return /<a\b[^>]*>(.*?)<\/a>/.exec(html)?.[1] ?? null
}

describe('the publisher credit', () => {
  it('reads "listed by <venue> via <account>"', () => {
    const html = renderToStaticMarkup(
      <PublisherCredit did={DID} venue={eventVenueLine('FRIM', 'VenueCMS')} />,
    )
    expect(text(html)).toBe('Event listed by FRIM via VenueCMS')
  })

  it('links the account, never the venue credited beside it', () => {
    const html = renderToStaticMarkup(
      <PublisherCredit did={DID} venue={eventVenueLine('FRIM', 'VenueCMS')} />,
    )
    expect(linkText(html)).toBe('VenueCMS')
    expect(html).toContain(`href="/venues/${encodeURIComponent(DID)}"`)
  })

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

  it('still credits the venue when the account has no label', () => {
    const html = renderToStaticMarkup(
      <PublisherCredit did={DID} venue={eventVenueLine('FRIM', null)} />,
    )
    expect(text(html)).toBe('Event listed by FRIM')
  })

  it('shows no outbound glyph when the sentence leads nowhere', () => {
    const credited = renderToStaticMarkup(
      <PublisherCredit did={DID} venue={eventVenueLine('FRIM', null)} />,
    )
    expect(linkText(credited)).toBeNull()
    expect(credited).not.toContain('<svg')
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

  it('renders nothing for a DID the venue route will not take', () => {
    const html = renderToStaticMarkup(
      <PublisherCredit
        did="did:web:example.com%2Fvenue"
        venue={eventVenueLine('FRIM', 'VenueCMS')}
      />,
    )
    expect(html).toBe('')
  })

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
