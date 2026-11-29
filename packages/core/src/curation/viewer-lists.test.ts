import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cachedSubjects,
  invalidateSubjects,
  resetSubjectsCache,
  subjectsKey,
} from './viewer-lists.ts'
import type { SubjectsCacheDeps } from './viewer-lists.ts'

const VIEWER = 'did:plc:viewer'
const COLLECTION = 'app.venue.bookmark'

// A store standing in for redis, so the suite exercises the real two-layer
// path rather than the memory layer alone.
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
      return true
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

    // fetchForYou, fetchForYouFiltered and fetchForYouEarlier all fire from
    // one loader, each walking both collections.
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
      dropCached: async () => true,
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
    expect(deps.store.size).toBe(1)
  })

  it('never lets a failed drop reach the write that triggered it', async () => {
    const deps = fakeDeps()
    await cachedSubjects(VIEWER, COLLECTION, async () => ['at://before'], deps)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    // Best effort by design: the entry then stands until its TTL, which is what
    // keeps that TTL short.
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

  // A drop that never reached redis leaves the viewer looking at a list they
  // have already changed, so it is reported rather than passing for a success.
  it('says so when a drop never reached redis', async () => {
    const deps = fakeDeps()
    await cachedSubjects(VIEWER, COLLECTION, async () => ['at://before'], deps)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await invalidateSubjects(VIEWER, COLLECTION, {
      ...deps,
      dropCached: async () => false,
    })

    expect(error).toHaveBeenCalledWith(
      '[viewer-lists] drop lost, redis unreachable',
      subjectsKey(VIEWER, COLLECTION),
    )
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

    // The narrow window the post-write check exists for: the walk has finished
    // and passed the pre-write check, its store write is in flight, and the
    // save lands inside it — so the write re-creates the key the invalidation
    // just dropped.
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

    expect(deps.store.size).toBe(0)
  })

  it('does not let a walk already in flight cache its pre-write answer', async () => {
    const deps = fakeDeps()
    let finishWalk: (subjects: string[]) => void = () => undefined
    const walk = new Promise<string[]>((resolve) => {
      finishWalk = resolve
    })

    // The feed read starts, then the viewer saves, then the read's walk lands
    // carrying the collection as it was before the save.
    const inFlight = cachedSubjects(VIEWER, COLLECTION, () => walk, deps)
    await invalidateSubjects(VIEWER, COLLECTION, deps)
    finishWalk(['at://before-the-save'])

    // It still answers its own caller — it is only barred from caching.
    await expect(inFlight).resolves.toEqual(['at://before-the-save'])
    expect(deps.store.size).toBe(0)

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
})
