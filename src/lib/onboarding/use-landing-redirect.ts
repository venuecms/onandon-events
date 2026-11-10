// The landing page's gate: a viewer `/` cannot show a feed to is sent
// somewhere it can. A viewer with nothing set up goes to /welcome (VEN-1064),
// and a signed-out viewer who has already been through it goes to the listing
// (VEN-1087) — the two answers are landingRedirect's, and this is the wiring.
// The awkward part of it is *when* the answer is knowable.
//
// Not a loader redirect, which is where a gate like this belongs: half of what
// it reads is localStorage, and the server has none. So it runs after mount,
// and the document the viewer arrives on is the landing page — the hero or the
// feed skeleton for a moment, then the page they were owed. The alternative is
// holding the whole page on a storage read that only the client can do, which
// would put a blank document in front of every visitor to buy a smoother
// arrival for the ones who get bounced (and would undo VEN-978/996 on the
// way).
//
// The price is paid in reads as well as in paint: signed out the loader
// fetches nothing (VEN-978), so all three columns under the hero start their
// own reads after mount, in the commit this effect runs in, and a bounced
// visit abandons every one of them. The public feed column's is the worst —
// it reads the listing's first page unlocated, and the /events it hops to
// reads that page under the stored location, so for the viewer who has one
// (which /welcome writes on its way out) both are paid in full rather than
// the second answering from the first.
//
// Holding just those columns back until this answers — as opposed to holding
// the document, which is the rejected fix above — would save all three. It is
// not free either: SSR already paints each column's own pending state, so the
// parent would have to reproduce all three to keep the hydration pass
// identical, DiscoveryRail's included, and they would drift. A read abandoned
// after mount is the cheaper mistake, and it is only paid by the visitors
// being bounced.
//
// `replace`, so Back goes where the viewer came from rather than onto the page
// that bounced them; and the router's own history entry for `/` is not worth
// keeping when nothing was ever shown on it. The cost is the one nav/items.ts
// names for the /search alias, and it is worse here than there: `/` is in both
// nav rows *and* is the wordmark, for every viewer, so a bounced one has three
// controls that push an entry this replaces — each tap stacking another Back
// press that leaves the URL where it was. Which of those controls should point
// at `/` for a viewer who cannot stay there is a nav-model decision rather
// than this gate's, and is tracked as a VEN-1087 follow-up.
//
// No `search`: the destination takes the viewer's picks from the stores that
// hold them, and there is nothing on the URL worth carrying. Deliberately
// unlike `/`'s own beforeLoad, which forwards the whole search object — that
// one is answering a *legacy inbound link*, whose query string is the only
// thing it has to go on, where this is an internal hop whose `/` pageview has
// already been captured with whatever it arrived with (posthog captures
// history changes, so the hop itself is two pageviews either way). Carrying
// `prev` across would also re-emit anything that reached `/` some other way,
// and coordinates in the address bar are what VEN-1085 was.

import { useNavigate } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import {
  isOnboarded,
  landingRedirect,
  readInterests,
  readRegion,
} from './first-run'
import type { SavedPicks } from './first-run'

export function useLandingRedirect({
  signedIn,
  followedDids,
  prefs,
  enabled = true,
}: {
  signedIn: boolean
  // The account half, from the viewer's own payload. Signed out there is none
  // to read, and landingRedirect ignores both.
  followedDids?: readonly string[]
  prefs?: SavedPicks | null
  // False where the caller knows the gate cannot be answered honestly — a
  // degraded payload (no follow list, so "follows nobody" would be a guess),
  // or a session that came back as nobody — and where it should not be asked
  // at all, which is a URL carrying filters: those *are* search parameters,
  // and a shared link must land on what it points at.
  enabled?: boolean
}): void {
  const navigate = useNavigate()
  // One decision per mount. The effect re-runs whenever the payload behind it
  // changes, and a navigation in flight leaves this component mounted for a
  // beat longer — without the latch, a second render would queue a second
  // navigation to the same place.
  const sent = useRef(false)
  useEffect(() => {
    if (!enabled || sent.current) return
    const to = landingRedirect({
      signedIn,
      onboarded: isOnboarded(),
      region: readRegion(),
      interests: readInterests(),
      followedDids,
      accountPicks: prefs,
    })
    if (to === null) return
    sent.current = true
    void navigate({ to, replace: true })
  }, [enabled, signedIn, followedDids, prefs, navigate])
}
