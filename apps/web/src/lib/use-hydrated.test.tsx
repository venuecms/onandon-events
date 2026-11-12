import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { useHydrated } from './use-hydrated'

// The guard for a whole class of bug rather than for this hook's three lines
// (VEN-996): a streamed page renders its chrome before its payload, so a
// control shaped by that payload is absent from the SSR markup — while the
// query cache is hydrated before React's first client render, which would
// therefore produce the control and make React throw the tree away. The hook
// is what holds the two renders to the same answer, and `false` on the server
// is the whole of its contract.
describe('useHydrated', () => {
  function Probe() {
    return <span>{String(useHydrated())}</span>
  }

  // The filter bar used to be the illustration here, since its facet pickers
  // were shaped by a streaming payload. VEN-1081 removed them, so the bar is
  // the same in both renders and has nothing left to prove. The live
  // consumers are the map (useMapPlatform, and the needs-location note) and
  // For You's own payload-shaped chrome.
  it('is false in a server render', () => {
    expect(renderToStaticMarkup(<Probe />)).toBe('<span>false</span>')
  })
})
