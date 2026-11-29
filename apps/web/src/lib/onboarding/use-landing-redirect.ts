// After mount, not a loader redirect: the gate reads localStorage, which the
// server has none of. `replace` so Back doesn't land on the bouncing page.

import { useNavigate } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { landingRedirect, readWelcomeGate } from './first-run'

export function useLandingRedirect(): void {
  const navigate = useNavigate()
  // One decision per mount: an in-flight navigation would otherwise be queued twice.
  const sent = useRef(false)
  useEffect(() => {
    if (sent.current) return
    const to = landingRedirect(readWelcomeGate())
    if (to === null) return
    sent.current = true
    void navigate({ to, replace: true })
  }, [navigate])
}
