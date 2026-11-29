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
    expect(root).toMatch(/<Analytics\s*\/>/)
    const shell = root.slice(root.indexOf('function RootDocument'))
    expect(shell).toMatch(/<Analytics\s*\/>/)
  })
})
