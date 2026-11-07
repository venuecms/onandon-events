import { Link } from '@tanstack/react-router'
import { ExternalLink } from 'lucide-react'
import {
  EXTERNAL_LINK_GLYPH_CLASS,
  MUTED_LINK_CLASS,
  NAME_LINK_CLASS,
} from '#/lib/display'
import { isDid } from '#/lib/url'
import { cn } from '#/lib/utils'
import type { EventVenueLine } from '#/lib/venues/profile'

// The frame's publisher credit, in the event page's control row — who listed
// this event, with the follow and save pills right beside it, since what
// those act on is the publisher (VEN-1044).
//
// "Event listed by FRIM via VenueCMS" (VEN-1055). A VenueCMS site with no
// atproto account of its own publishes through the shared venuecms.com
// identity, so this read "Event listed by VenueCMS" and the site that
// actually listed the event was named nowhere on the page. Both names now,
// in the app's site-via-account phrasing — and with the heading line now
// answering "where" instead (see headingPlace), this is where the publisher
// is named for any record that locates itself, which is nearly all of them.
// So the sentence renders on *either* name rather than only on a resolved
// account: gated on the account alone, a repo the appview cannot label would
// leave "FRIM" off the page entirely.
//
// Only the account is a link, and that is the VEN-844 rule rather than a
// layout choice: /venues/$did is the *publishing repo's* page, titled after
// whatever that repo resolves to, and the repo may be an aggregator carrying
// many venues' events. Link text naming one of those venues would point a
// name at a page about something else — which is why eventVenueLine
// documents its `name` as not-a-link. So the venue is credited in plain
// text, "via" hands over, and the anchor is the account alone, whose name is
// what the page on the other side is titled with.
//
// Nothing at all for a DID that fails the shared isDid charset gate: the
// venue route 404s those, so there is no destination to disagree with. That
// strands nobody, and neither does the account-less sentence below — the
// event page's "All events from …" column links the same DID under the same
// gate.
//
// Its own component, rather than ninety lines inside the route, because the
// sentence is the thing worth testing and a route behind a loader, a server
// fn and a suspending query cannot be rendered in a test. Here the spacing,
// the link's extent and the glyph's gate are all read off real markup
// instead of asserted about the source (see publisher-credit.test.tsx).
export function PublisherCredit({
  did,
  venue,
}: {
  did: string
  venue: EventVenueLine
}) {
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
          Event listed by{' '}
          {venue.name ? (
            <span className="font-semibold text-foreground">{venue.name}</span>
          ) : null}
          {/* Only when there really are two names to join. Either can be
              missing: a venue with its own account collapses to one name
              (VEN-1027), and a repo the appview cannot resolve has no label
              at all — a bare DID is not one. */}
          {venue.name && venue.account ? ' via ' : null}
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
          Venue page
        </Link>
      )}
    </span>
  )
}
