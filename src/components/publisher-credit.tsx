import { Link } from '@tanstack/react-router'
import { ExternalLink } from 'lucide-react'
import {
  EXTERNAL_LINK_GLYPH_CLASS,
  MUTED_LINK_CLASS,
  NAME_LINK_CLASS,
} from '#/lib/display'
import { isDid } from '#/lib/url'
import { cn } from '#/lib/utils'
import { useTranslate } from '#/lib/i18n/context'
import type { EventVenueLine } from '#/lib/venues/profile'

// "Event listed by FRIM via VenueCMS". A VenueCMS site with no atproto account
// publishes through the shared venuecms.com identity, so naming only the
// account left the site that listed the event off the page entirely. The
// sentence renders on *either* name, since gating on the account alone would
// drop the site for a repo the appview cannot label.
//
// Only the account is a link: /venues/$did is the *publishing repo's* page,
// and the repo may be an aggregator carrying many venues' events, so link text
// naming one venue would point a name at a page about something else. A DID
// failing the isDid gate gets no link at all — the venue route 404s those.
//
// Its own component because the sentence is the thing worth testing, and a
// route behind a loader, a server fn and a suspending query cannot be
// rendered in a test.
export function PublisherCredit({
  did,
  venue,
}: {
  did: string
  venue: EventVenueLine
}) {
  const t = useTranslate()
  if (!isDid(did)) return null
  // Whether anything in the sentence leads somewhere: the account's link, or
  // the "Venue page" fallback a page that knows neither name gets. The glyph
  // is gated on it, because an outbound mark in front of inert text promises
  // a destination the row has not got — which is exactly the state a
  // credited venue whose account the appview could not resolve is in.
  const linked = Boolean(venue.account) || !venue.name
  // Inline flow, deliberately not a row of flex items with `gap` between
  // them. This is prose: the parts need real spaces, or the line is one word
  // to a copy, to find-in-page and to a screen reader
  // ("Event listed byFRIMviaVenueCMS"), and it needs to wrap between words
  // rather than only at the four boundaries a flex row would offer.
  return (
    <span className="text-sm wrap-anywhere text-muted-foreground">
      {linked ? (
        // The frame's credit glyph: the same icon the page's outbound links
        // carry, in the row's muted ink rather than the red highlight the
        // outbound arrows get (VEN-1044). Nudged off the baseline so it sits
        // with the x-height of the words beside it instead of on their feet.
        <ExternalLink
          className={cn(
            EXTERNAL_LINK_GLYPH_CLASS,
            'mr-1.5 inline align-[-0.1875em]',
          )}
          aria-hidden
        />
      ) : null}
      {venue.name || venue.account ? (
        <>
          {t('publisher.listedBy')}{' '}
          {venue.name ? (
            <span className="font-semibold text-foreground">{venue.name}</span>
          ) : null}
          {/* Only when there really are two names to join. Either can be
              missing: a venue with its own account collapses to one name
              (VEN-1027), and a repo the appview cannot resolve has no label
              at all — a bare DID is not one. */}
          {venue.name && venue.account ? ` ${t('publisher.via')} ` : null}
          {venue.account ? (
            <Link
              to="/venues/$did"
              params={{ did }}
              // The shared name-as-a-link register, emphasised: it is the
              // one clickable name in a sentence of names, and with only a
              // hover underline it was indistinguishable at rest from the
              // venue credited beside it.
              className={cn(NAME_LINK_CLASS, 'font-semibold text-foreground')}
            >
              {venue.account}
            </Link>
          ) : null}
        </>
      ) : (
        // Neither name: the DID is all this page has, and a DID is not a
        // credit. Name the destination instead.
        <Link to="/venues/$did" params={{ did }} className={MUTED_LINK_CLASS}>
          {t('venue.page')}
        </Link>
      )}
    </span>
  )
}
