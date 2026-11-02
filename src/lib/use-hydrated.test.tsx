import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { useHydrated } from './use-hydrated'
import { EventFilters } from '#/components/event-filters'
import { facetsState } from '#/lib/events/filter'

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

  it('is false in a server render', () => {
    expect(renderToStaticMarkup(<Probe />)).toBe('<span>false</span>')
  })

  // The consequence, stated where someone changing the filter bar will see
  // it: an SSR pass that emits the pickers is a mismatch waiting to happen,
  // because the server does not have a total to decide them by.
  it('keeps the facet pickers out of the server render', () => {
    const html = renderToStaticMarkup(
      <EventFilters
        search={{}}
        modes={[]}
        facets={facetsState(undefined)}
        onApply={() => {}}
        onClear={() => {}}
      />,
    )
    expect(html).not.toContain('Location')
    // The form is the half that does work before hydration, and it stays.
    expect(html).toContain('name="q"')
  })
})
