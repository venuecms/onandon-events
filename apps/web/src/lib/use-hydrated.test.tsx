import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { useHydrated } from './use-hydrated'

describe('useHydrated', () => {
  function Probe() {
    return <span>{String(useHydrated())}</span>
  }

  it('is false in a server render', () => {
    expect(renderToStaticMarkup(<Probe />)).toBe('<span>false</span>')
  })
})
