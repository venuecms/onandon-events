import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cachedSubjects,
  invalidateSubjects,
  resetSubjectsCache,
  subjectsGenerationCount,
  subjectsKey,
} from './viewer-lists.ts'
import type { SubjectsCacheDeps } from './viewer-lists.ts'

const VIEWER = 'did:plc:viewer'
const COLLECTION = 'app.venue.bookmark'

function fakeDeps(): SubjectsCacheDeps & { store: Map<string, string> } {
  const store = new Map<string, string>()
  return {
    store,
    readCached: async (key) => store.get(key) ?? null,
    writeCached: async (key, raw) => {
      store.set(key, raw)
    },
    dropCached: async (key) => {
      store.delete(key)
    },
  }
}

afterEach(() => {
  resetSubjectsCache()
})

describe('cachedSubjects', () => {
  it('walks the PDS on a cold read and answers from the cache after', async () => {
    const deps = fakeDeps()
    const load = vi.fn(async () => ['at://one', 'at://two'])

    const first = await cachedSubjects(VIEWER, COLLECTION, load, deps)
    const second = await cachedSubjects(VIEWER, COLLECTION, load, deps)

    expect(first).toEqual(['at://one', 'at://two'])
    expect(second).toEqual(['at://one', 'at://two'])
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('collapses concurrent walks into one, which is the page-load case', async () => {
    const deps = fakeDeps()
    const load = vi.fn(async () => ['at://one'])

    const answers = await Promise.all([
      cachedSubjects(VIEWER, COLLECTION, load, deps),
      cachedSubjects(VIEWER, COLLECTION, load, deps),
      cachedSubjects(VIEWER, COLLECTION, load, deps),
    ])

    expect(answers).toEqual([['at://one'], ['at://one'], ['at://one']])
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('reads another instance’s stored answer without walking', async () => {
    const deps = fakeDeps()
    await cachedSubjects(VIEWER, COLLECTION, async () => ['at://stored'], deps)
    resetSubjectsCache()

    const load = vi.fn(async () => ['at://walked'])
    const answer = await cachedSubjects(VIEWER, COLLECTION, load, deps)

    expect(answer).toEqual(['at://stored'])
    expect(load).not.toHaveBeenCalled()
  })

  it('caches an empty list, which is a real answer for a new account', async () => {
    const deps = fakeDeps()
    const load = vi.fn(async () => [])

    await cachedSubjects(VIEWER, COLLECTION, load, deps)
    await cachedSubjects(VIEWER, COLLECTION, load, deps)

    expect(load).toHaveBeenCalledTimes(1)
  })

  it('keeps viewers and collections apart', async () => {
    const deps = fakeDeps()
    const mine = await cachedSubjects(
      VIEWER,
      COLLECTION,
      async () => ['a'],
      deps,
    )
    const theirs = await cachedSubjects(
      'did:plc:other',
      COLLECTION,
      async () => ['b'],
      deps,
    )
    const otherCollection = await cachedSubjects(
      VIEWER,
      'app.venue.follow',
      async () => ['c'],
      deps,
    )

    expect(mine).toEqual(['a'])
    expect(theirs).toEqual(['b'])
    expect(otherCollection).toEqual(['c'])
  })

  it('does not cache a failed walk, so a recovered PDS is used at once', async () => {
    const deps = fakeDeps()
    const load = vi
      .fn<() => Promise<string[]>>()
      .mockRejectedValueOnce(new Error('pds down'))
      .mockResolvedValueOnce(['at://back'])

    await expect(
      cachedSubjects(VIEWER, COLLECTION, load, deps),
    ).rejects.toThrow('pds down')

    await expect(
      cachedSubjects(VIEWER, COLLECTION, load, deps),
    ).resolves.toEqual(['at://back'])
  })

  it('answers from the walk when the cache is unreachable', async () => {
    const broken: SubjectsCacheDeps = {
      readCached: async () => {
        throw new Error('redis down')
      },
      writeCached: async () => {
        throw new Error('redis down')
      },
      dropCached: async () => undefined,
    }
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await expect(
      cachedSubjects(VIEWER, COLLECTION, async () => ['at://one'], broken),
    ).resolves.toEqual(['at://one'])

    error.mockRestore()
  })

  it('ignores a stored entry that is not a subject list', async () => {
    const deps = fakeDeps()
    deps.store.set(subjectsKey(VIEWER, COLLECTION), '{"subjects":[1,2]}')
    const load = vi.fn(async () => ['at://walked'])

    await expect(
      cachedSubjects(VIEWER, COLLECTION, load, deps),
    ).resolves.toEqual(['at://walked'])
    expect(load).toHaveBeenCalledTimes(1)
  })
})

function seedEntry(
  deps: ReturnType<typeof fakeDeps>,
  subjects: string[],
  fetchedAt?: number,
): void {
  deps.store.set(
    subjectsKey(VIEWER, COLLECTION),
    JSON.stringify(
      fetchedAt === undefined ? { subjects } : { subjects, fetchedAt },
    ),
  )
}

function storedSubjects(deps: ReturnType<typeof fakeDeps>): string[] {
  const raw = deps.store.get(subjectsKey(VIEWER, COLLECTION))
  if (raw === undefined) return []
  return (JSON.parse(raw) as { subjects: string[] }).subjects
}

describe('stale entries', () => {
  it('serves a stale entry at once and refreshes it in the background', async () => {
    const deps = fakeDeps()
    seedEntry(deps, ['at://old'], 0)
    const load = vi.fn(async () => ['at://new'])

    await expect(
      cachedSubjects(VIEWER, COLLECTION, load, deps),
    ).resolves.toEqual(['at://old'])
    expect(load).toHaveBeenCalledTimes(1)

    await vi.waitFor(() => expect(storedSubjects(deps)).toEqual(['at://new']))
    await expect(
      cachedSubjects(VIEWER, COLLECTION, vi.fn(), deps),
    ).resolves.toEqual(['at://new'])
  })

  it('never walks for a fresh entry', async () => {
    const deps = fakeDeps()
    seedEntry(deps, ['at://kept'], Date.now())
    const load = vi.fn(async () => ['at://unused'])

    await expect(
      cachedSubjects(VIEWER, COLLECTION, load, deps),
    ).resolves.toEqual(['at://kept'])
    await Promise.resolve()
    expect(load).not.toHaveBeenCalled()
  })

  it('treats an entry from before the stamp existed as stale', async () => {
    const deps = fakeDeps()
    seedEntry(deps, ['at://old'])
    const load = vi.fn(async () => ['at://new'])

    await expect(
      cachedSubjects(VIEWER, COLLECTION, load, deps),
    ).resolves.toEqual(['at://old'])
    await vi.waitFor(() => expect(storedSubjects(deps)).toEqual(['at://new']))
  })

  it('shares one background walk across stale reads', async () => {
    const deps = fakeDeps()
    seedEntry(deps, ['at://old'], 0)
    let finishWalk: (subjects: string[]) => void = () => undefined
    const walk = new Promise<string[]>((resolve) => {
      finishWalk = resolve
    })
    const load = vi.fn(() => walk)

    await expect(
      cachedSubjects(VIEWER, COLLECTION, load, deps),
    ).resolves.toEqual(['at://old'])
    await expect(
      cachedSubjects(VIEWER, COLLECTION, load, deps),
    ).resolves.toEqual(['at://old'])
    expect(load).toHaveBeenCalledTimes(1)

    finishWalk(['at://new'])
    await vi.waitFor(() => expect(storedSubjects(deps)).toEqual(['at://new']))
  })

  it('bars a refresh overtaken by a save from storing its pre-save list', async () => {
    const deps = fakeDeps()
    seedEntry(deps, ['at://old'], 0)
    let finishWalk: (subjects: string[]) => void = () => undefined
    const walk = new Promise<string[]>((resolve) => {
      finishWalk = resolve
    })

    await cachedSubjects(VIEWER, COLLECTION, () => walk, deps)
    await invalidateSubjects(VIEWER, COLLECTION, deps)
    finishWalk(['at://pre-save'])
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(deps.store.has(subjectsKey(VIEWER, COLLECTION))).toBe(false)
  })

  it('bars a refresh overtaken by a save on another instance', async () => {
    const deps = fakeDeps()
    seedEntry(deps, ['at://old'], 0)
    let finishWalk: (subjects: string[]) => void = () => undefined
    const walk = new Promise<string[]>((resolve) => {
      finishWalk = resolve
    })

    await cachedSubjects(VIEWER, COLLECTION, () => walk, deps)
    // The other instance drops the entry and leaves its barrier; this
    // process's generations never hear of it.
    deps.store.delete(subjectsKey(VIEWER, COLLECTION))
    deps.store.set(
      `${subjectsKey(VIEWER, COLLECTION)}:saved`,
      String(Date.now() + 60_000),
    )
    finishWalk(['at://pre-save'])
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(deps.store.has(subjectsKey(VIEWER, COLLECTION))).toBe(false)
  })

  it('keeps answering from the stale entry when the refresh walk fails', async () => {
    const deps = fakeDeps()
    seedEntry(deps, ['at://old'], 0)
    const load = vi
      .fn<() => Promise<string[]>>()
      .mockRejectedValue(new Error('pds down'))

    await expect(
      cachedSubjects(VIEWER, COLLECTION, load, deps),
    ).resolves.toEqual(['at://old'])
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1))
    expect(storedSubjects(deps)).toEqual(['at://old'])
  })
})

describe('invalidateSubjects', () => {
  it('makes the next read walk again, in both layers', async () => {
    const deps = fakeDeps()
    const load = vi
      .fn<() => Promise<string[]>>()
      .mockResolvedValueOnce(['at://before'])
      .mockResolvedValueOnce(['at://after'])

    await cachedSubjects(VIEWER, COLLECTION, load, deps)
    await invalidateSubjects(VIEWER, COLLECTION, deps)

    await expect(
      cachedSubjects(VIEWER, COLLECTION, load, deps),
    ).resolves.toEqual(['at://after'])
    expect(storedSubjects(deps)).toEqual(['at://after'])
  })

  it('never lets a failed drop reach the write that triggered it', async () => {
    const deps = fakeDeps()
    await cachedSubjects(VIEWER, COLLECTION, async () => ['at://before'], deps)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await expect(
      invalidateSubjects(VIEWER, COLLECTION, {
        ...deps,
        dropCached: async () => {
          throw new Error('redis down')
        },
      }),
    ).resolves.toBeUndefined()

    error.mockRestore()
  })

  it('drops an entry it stored while the invalidation was landing', async () => {
    const deps = fakeDeps()
    let writeStarted: () => void = () => undefined
    const started = new Promise<void>((resolve) => {
      writeStarted = resolve
    })
    let releaseWrite: () => void = () => undefined
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve
    })
    const slowWrite: SubjectsCacheDeps = {
      ...deps,
      writeCached: async (key, raw) => {
        writeStarted()
        await writeGate
        deps.store.set(key, raw)
      },
    }

    const reading = cachedSubjects(
      VIEWER,
      COLLECTION,
      async () => ['at://before-the-save'],
      slowWrite,
    )
    await started
    await invalidateSubjects(VIEWER, COLLECTION, deps)
    releaseWrite()
    await reading

    expect(deps.store.has(subjectsKey(VIEWER, COLLECTION))).toBe(false)
  })

  it('does not let a walk already in flight cache its pre-write answer', async () => {
    const deps = fakeDeps()
    let finishWalk: (subjects: string[]) => void = () => undefined
    const walk = new Promise<string[]>((resolve) => {
      finishWalk = resolve
    })

    const inFlight = cachedSubjects(VIEWER, COLLECTION, () => walk, deps)
    await invalidateSubjects(VIEWER, COLLECTION, deps)
    finishWalk(['at://before-the-save'])

    await expect(inFlight).resolves.toEqual(['at://before-the-save'])
    expect(deps.store.has(subjectsKey(VIEWER, COLLECTION))).toBe(false)

    const load = vi.fn(async () => ['at://before-the-save', 'at://just-saved'])
    await expect(
      cachedSubjects(VIEWER, COLLECTION, load, deps),
    ).resolves.toEqual(['at://before-the-save', 'at://just-saved'])
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('leaves the newer walk’s entries in place when an older one lands', async () => {
    const deps = fakeDeps()
    let finishFirst: (subjects: string[]) => void = () => undefined
    const first = new Promise<string[]>((resolve) => {
      finishFirst = resolve
    })
    const stale = cachedSubjects(VIEWER, COLLECTION, () => first, deps)
    await invalidateSubjects(VIEWER, COLLECTION, deps)

    const fresh = await cachedSubjects(
      VIEWER,
      COLLECTION,
      async () => ['at://fresh'],
      deps,
    )
    finishFirst(['at://stale'])
    await stale

    expect(fresh).toEqual(['at://fresh'])
    const load = vi.fn(async () => ['at://rewalked'])
    await expect(
      cachedSubjects(VIEWER, COLLECTION, load, deps),
    ).resolves.toEqual(['at://fresh'])
    expect(load).not.toHaveBeenCalled()
  })

  it('leaves another viewer’s entry alone', async () => {
    const deps = fakeDeps()
    await cachedSubjects(VIEWER, COLLECTION, async () => ['mine'], deps)
    await cachedSubjects(
      'did:plc:other',
      COLLECTION,
      async () => ['theirs'],
      deps,
    )

    await invalidateSubjects(VIEWER, COLLECTION, deps)

    const load = vi.fn(async () => ['rewalked'])
    await expect(
      cachedSubjects('did:plc:other', COLLECTION, load, deps),
    ).resolves.toEqual(['theirs'])
    expect(load).not.toHaveBeenCalled()
  })

  it('forgets saves older than any walk could still be in flight', async () => {
    vi.useFakeTimers()
    try {
      const deps = fakeDeps()
      await invalidateSubjects(VIEWER, COLLECTION, deps)
      expect(subjectsGenerationCount()).toBe(1)

      vi.advanceTimersByTime(61 * 60 * 1000)
      await invalidateSubjects('did:plc:other', COLLECTION, deps)
      expect(subjectsGenerationCount()).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
