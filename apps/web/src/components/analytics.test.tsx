import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Analytics } from './analytics'

const startAnalytics = vi.hoisted(() => vi.fn())
vi.mock('#/lib/analytics/client', () => ({ startAnalytics }))

describe('<Analytics />', () => {
  it('renders nothing into the document', () => {
    expect(renderToStaticMarkup(<Analytics />)).toBe('')
  })

  it('does not start the SDK during the server render', () => {
    // posthog-js needs a window, and the dynamic import inside
    // startAnalytics would be a server-side fetch of a browser bundle. The
    // mount effect is what keeps both out of SSR — a module-scope or
    // render-time call would not.
    startAnalytics.mockClear()
    renderToStaticMarkup(<Analytics />)
    expect(startAnalytics).not.toHaveBeenCalled()
  })
})

describe('where it is mounted', () => {
  const root = readFileSync(
    resolve(__dirname, '..', 'routes', '__root.tsx'),
    'utf8',
  )

  it('lives in the root document shell, not in the routed layout', () => {
    // The shell renders once per document; RootLayout re-renders around the
    // <Outlet />. Mounted in the layout, a remount would re-run the effect —
    // harmless today only because `start()` is idempotent. Asserted here so
    // the reason it sits in the shell survives the next edit to this file.
    expect(root).toMatch(/<Analytics\s*\/>/)
    const shell = root.slice(root.indexOf('function RootDocument'))
    expect(shell).toMatch(/<Analytics\s*\/>/)
  })
})
