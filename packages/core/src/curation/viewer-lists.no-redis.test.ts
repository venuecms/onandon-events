import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invalidateSubjects } from './viewer-lists.ts'

// Its own file because the client getter memoizes for the life of the module: a
// case sharing a file with one that connects would never reach this path.

describe('invalidateSubjects with no redis configured', () => {
  beforeEach(() => {
    vi.stubEnv('REDIS_URL', undefined)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  // A deployment without redis stored nothing, so there is no stale list to
  // warn about — and a save there would otherwise log on every press.
  it('says nothing about a drop there was never an entry for', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})

    await invalidateSubjects('did:plc:viewer', 'app.venue.bookmark')

    expect(errors).not.toHaveBeenCalled()
  })
})
