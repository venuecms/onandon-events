import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SIGNUP_PROVIDERS } from '#/lib/auth/signup-providers'
import type { ComponentType } from 'react'

vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({
    ...opts,
    useSearch: () => ({}),
  }),
  redirect: (options: unknown) => options,
}))
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: [] }),
  queryOptions: (options: unknown) => options,
  keepPreviousData: undefined,
}))
vi.mock('#/lib/auth/api', () => ({
  hasActiveSession: vi.fn(),
  startAtprotoLogin: vi.fn(),
}))
vi.mock('#/lib/analytics/client', () => ({ track: vi.fn() }))

const { Route } = await import('./login')
const Login = (Route as unknown as { component: ComponentType }).component

describe('login', () => {
  const html = renderToStaticMarkup(<Login />)

  it('offers a signup link per provider, opening on the host itself', () => {
    for (const provider of SIGNUP_PROVIDERS) {
      expect(html).toContain(`href="${provider.url}"`)
      expect(html).toContain(provider.label)
    }
    const external = html.match(/target="_blank"/g)
    expect(external).toHaveLength(SIGNUP_PROVIDERS.length)
  })

  it('offers Blacksky, Eurosky and Bluesky in that order (VEN-1068)', () => {
    expect(SIGNUP_PROVIDERS.map((p) => p.label)).toEqual([
      'Blacksky',
      'Eurosky',
      'Bluesky',
    ])
  })

  it('wires the handle input up as a combobox over the suggestion list', () => {
    expect(html).toContain('role="combobox"')
    expect(html).toContain('aria-autocomplete="list"')
    // A dangling aria-controls IDREF is what every audit flags.
    expect(html).not.toContain('role="listbox"')
    expect(html).not.toContain('aria-controls')
  })
})
