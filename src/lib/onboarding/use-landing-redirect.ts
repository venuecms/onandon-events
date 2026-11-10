// The wiring for landingRedirect's answer. Not a loader redirect, where a gate
// like this belongs, because what it reads is localStorage and the server has
// none — so it runs after mount and the visitor arrives on the landing page for
// a moment. Holding the document instead would put a blank page in front of
// every visitor to smooth the arrival of the bounced ones.
//
// That costs reads as well as paint: signed out the loader fetches nothing, so
// all three columns under the hero start their own reads in this effect's
// commit and a bounced visit abandons every one. Holding just those columns
// back would save them, but SSR already paints each one's pending state, so
// the parent would have to reproduce all three to keep hydration identical.
//
// Only the signed-out half of `/` calls this (VEN-1098): a signed-in viewer
// stays on For You and reads FollowNothingNote there instead.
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

export function useLandingRedirect(): void {
  const navigate = useNavigate()
  // One decision per mount: a navigation in flight leaves this component
  // mounted for a beat longer, so a re-run would queue a second navigation to
  // the same place.
  const sent = useRef(false)
  useEffect(() => {
    if (sent.current) return
    const to = landingRedirect({
      onboarded: isOnboarded(),
      region: readRegion(),
      interests: readInterests(),
    })
    if (to === null) return
    sent.current = true
    void navigate({ to, replace: true })
  }, [navigate])
}
