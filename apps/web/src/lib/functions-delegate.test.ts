import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Parity with the API, held structurally rather than by two suites agreeing.
//
// Every viewer-scoped answer is built once, in @onandon/events-core, and these server
// fns are adapters over it — they parse the same @onandon/events-contracts schema the
// Hono route parses and hand the result to the same function. A handler that
// grew a branch of its own here would be a payload apps/web and apps/api
// disagree about, which is exactly the drift VEN-1116 would then have to find.

const LIB = new URL('.', import.meta.url).pathname

const ADAPTERS: ReadonlyArray<{
  module: string
  delegatesTo: ReadonlyArray<string>
}> = [
  {
    module: 'curation/functions.ts',
    delegatesTo: [
      '@onandon/events-core/curation/for-you',
      '@onandon/events-core/curation/submit',
    ],
  },
  {
    module: 'activity/functions.ts',
    delegatesTo: ['@onandon/events-core/activity/read'],
  },
  {
    module: 'viewer/functions.ts',
    delegatesTo: ['@onandon/events-core/viewer/read'],
  },
  {
    module: 'rsvp/functions.ts',
    delegatesTo: ['@onandon/events-core/rsvp/submit'],
  },
  {
    module: 'onboarding/functions.ts',
    delegatesTo: ['@onandon/events-core/onboarding/submit'],
  },
  {
    module: 'venues/functions.ts',
    delegatesTo: ['@onandon/events-core/venues/viewer'],
  },
  {
    module: 'map/functions.ts',
    delegatesTo: ['@onandon/events-core/map/read'],
  },
  {
    module: 'i18n/functions.ts',
    delegatesTo: ['@onandon/events-core/i18n/detect'],
  },
]

function source(module: string): string {
  return readFileSync(join(LIB, module), 'utf8')
}

describe('the viewer-scoped server fns are adapters over @onandon/events-core', () => {
  it.each(ADAPTERS)('$module reads its answers from core', (adapter) => {
    const text = source(adapter.module)

    for (const specifier of adapter.delegatesTo) {
      expect(text).toContain(`from '${specifier}'`)
    }
  })

  // The For You payloads are the ones with a cache rule attached, and the one
  // place a `cache()` would be most tempting: the feed is expensive and looks
  // shareable right up until you notice it is scoped to one viewer's follows.
  it.each([
    'curation/functions.ts',
    'activity/functions.ts',
    'viewer/functions.ts',
    'rsvp/functions.ts',
  ])('%s caches nothing', (module) => {
    const text = source(module)

    expect(text).not.toContain('cachePublicly')
    expect(text).not.toContain("from '@onandon/events-core/cache'")
  })
})
