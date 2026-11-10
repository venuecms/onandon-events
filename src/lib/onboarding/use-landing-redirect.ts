// The wiring for landingRedirect's answer. Not a loader redirect, where a gate
// like this belongs, because half of what it reads is localStorage and the
// server has none — so it runs after mount and the viewer arrives on the
// landing page for a moment. Holding the document instead would put a blank
// page in front of every visitor to smooth the arrival of the bounced ones.
//
// That costs reads as well as paint: signed out the loader fetches nothing, so
// all three columns under the hero start their own reads in this effect's
// commit and a bounced visit abandons every one. Holding just those columns
// back would save them, but SSR already paints each one's pending state, so
// the parent would have to reproduce all three to keep hydration identical.
//
// `replace`, so Back goes where the viewer came from rather than onto the page
// that bounced them. `/` is in both nav rows and is the wordmark, so a bounced
// viewer has three controls pushing an entry this replaces; which of them
// should point at `/` is a nav-model decision tracked as a follow-up.
//
// No `search`: the destination reads the viewer's picks from the stores that
// hold them. Unlike `/`'s own beforeLoad, which forwards the whole search
// object because a legacy inbound link's query string is all it has.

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
