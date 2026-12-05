import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  admitFacetRequest,
  admitFeedPage,
  admitFilters,
  admitMapFilters,
  admitVenuePage,
  sharesEmptyAnswer,
} from './cache-admission.ts'
import type { PageAdmission } from './cache-admission.ts'
import { CACHE_TTL_SECONDS } from './cache.ts'
import { DEFAULT_RADIUS_KM } from './events/filter.ts'
import {
  cursorOfFeedKey,
  decodeCursor,
  DEFAULT_PAGE_SIZE,
  feedClockMs,
} from './events/page.ts'

const redis = vi.hoisted(() => ({
  client: null as null | {
    get: (key: string) => Promise<string | null>
    set: (
      key: string,
      value: string,
      options: { EX: number },
    ) => Promise<unknown>
  },
}))

vi.mock('./events/store.ts', () => ({ KEY_PREFIX: 'test' }))

vi.mock('./redis.ts', () => ({
  failFastRedisClient: () => () => Promise.resolve(redis.client),
}))

function fakeRedis() {
  const values = new Map<string, string>()
  const client = {
    get: vi.fn((key: string) => Promise.resolve(values.get(key) ?? null)),
    set: vi.fn((key: string, value: string) => {
      values.set(key, value)
      return Promise.resolve('OK')
    }),
  }
  return { client, values }
}

const NOW = feedClockMs(Date.parse('2026-10-03T12:00:00.000Z'))

function cursorFor(uri: string): string {
  return cursorOfFeedKey({ t: NOW + 60_000, uri }, NOW)
}

function shared(admission: PageAdmission): Promise<boolean> {
  const check = admission.shared
  return typeof check === 'function' ? check() : Promise.resolve(check)
}

function resumeFrom(cursor: string) {
  const resume = decodeCursor(cursor)
  if (!resume) throw new Error(`undecodable cursor: ${cursor}`)
  return resume
}

beforeEach(() => {
  redis.client = null
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('admitFilters', () => {
  it('admits the grid, the radius options and the folded text', () => {
    expect(
      admitFilters({
        q: ' Drone ',
        mode: 'INPERSON',
        artist: 'Sote',
        tag: ['Techno'],
        lat: 52.51,
        lng: 13.44,
        radius: 25,
      }),
    ).toEqual({
      q: 'drone',
      location: undefined,
      city: undefined,
      mode: 'inperson',
      artist: 'sote',
      tag: ['techno'],
      lat: 52.51,
      lng: 13.44,
      radius: 25,
    })
  })

  it('keys a search by its tokens, as the reader matches it', () => {
    const drone = admitFilters({ q: 'drone' })
    expect(admitFilters({ q: 'DRONE?' })).toEqual(drone)
    expect(admitFilters({ q: '--drone--' })).toEqual(drone)
    expect(admitFilters({ q: '!!!' })).toEqual(admitFilters({}))
  })

  it('keys two tokens the same however they were typed', () => {
    expect(admitFilters({ q: 'drone techno' })).toEqual(
      admitFilters({ q: 'Techno  drone' }),
    )
    expect(admitFilters({ q: 'drone drone' })).toEqual(
      admitFilters({ q: 'drone' }),
    )
  })

  it('refuses a search of more tokens than a viewer types', () => {
    expect(admitFilters({ q: 'one two three four' })).not.toBeNull()
    expect(admitFilters({ q: 'one two three four five' })).toBeNull()
  })

  it('refuses a mode outside the enum, which matches nothing', () => {
    expect(admitFilters({ mode: 'VIRTUAL' })).toMatchObject({
      mode: 'virtual',
    })
    expect(admitFilters({ mode: 'onlineish' })).toBeNull()
  })

  it('shares nothing for a location, which is matched as a substring', () => {
    expect(admitFilters({ location: 'Berghain' })).toBeNull()
    expect(admitFilters({ q: 'drone', location: 'erghai' })).toBeNull()
  })

  it('refuses a coordinate off the grid', () => {
    expect(admitFilters({ lat: 52.510001, lng: 13.44 })).toBeNull()
    expect(admitFilters({ lat: 52.51, lng: 13.4432 })).toBeNull()
  })

  it('admits a coordinate the readers write', () => {
    expect(admitFilters({ lat: 52.51, lng: 13.44 })).toMatchObject({
      lat: 52.51,
      lng: 13.44,
    })
  })

  it('refuses a radius no picker offers', () => {
    expect(admitFilters({ lat: 52.51, lng: 13.44, radius: 20_000 })).toBeNull()
  })

  it('keys the default radius as the absence it means', () => {
    expect(
      admitFilters({ lat: 52.51, lng: 13.44, radius: DEFAULT_RADIUS_KM }),
    ).toEqual(admitFilters({ lat: 52.51, lng: 13.44 }))
    expect(admitFilters({ lat: 52.51, lng: 13.44, radius: 0 })).toEqual(
      admitFilters({ lat: 52.51, lng: 13.44 }),
    )
  })

  it('leaves the city label out, since no read filters on it', () => {
    expect(admitFilters({ q: 'drone', city: 'Berlin' })).toEqual(
      admitFilters({ q: 'drone', city: 'Malmö' }),
    )
  })

  it('drops a radius with no coordinates to size', () => {
    expect(admitFilters({ q: 'drone', radius: 20_000 })).toEqual(
      admitFilters({ q: 'drone' }),
    )
  })

  it('refuses text past the length a viewer types', () => {
    expect(admitFilters({ q: 'x'.repeat(129) })).toBeNull()
    expect(admitFilters({ artist: 'x'.repeat(129) })).toBeNull()
    expect(admitFilters({ tag: ['x'.repeat(129)] })).toBeNull()
  })

  it('refuses a combination of tags, which outnumber the tags themselves', () => {
    expect(admitFilters({ tag: ['drone'] })).not.toBeNull()
    expect(admitFilters({ tag: ['drone', 'techno'] })).toBeNull()
  })
})

describe('admitFacetRequest', () => {
  it('shares the picker sizes under a folded query', () => {
    expect(admitFacetRequest({ facet: 'tag', q: 'DRONE?', limit: 20 })).toEqual(
      { params: ['tag', 'drone', 20], shared: true },
    )
    expect(admitFacetRequest({ facet: 'city', q: '', limit: 50 })).toEqual({
      params: ['city', undefined, 50],
      shared: true,
    })
  })

  it('shares nothing for a size or a query nothing offers', () => {
    expect(
      admitFacetRequest({ facet: 'tag', q: 'drone', limit: 37 }),
    ).toMatchObject({ shared: false })
    expect(
      admitFacetRequest({ facet: 'tag', q: 'a b c d e', limit: 20 }),
    ).toMatchObject({ shared: false })
    expect(
      admitFacetRequest({ facet: 'tag', q: 'x'.repeat(129), limit: 20 }),
    ).toMatchObject({ shared: false })
  })
})

describe('sharesEmptyAnswer', () => {
  it('is the filters that come from a set small enough to read twice', () => {
    expect(sharesEmptyAnswer({})).toBe(true)
    expect(sharesEmptyAnswer({ mode: 'virtual' })).toBe(true)
    expect(sharesEmptyAnswer({ city: 'Berlin' })).toBe(true)
  })

  it('is not a text filter, a coordinate, or filters nothing is shared for', () => {
    expect(sharesEmptyAnswer({ q: 'drone' })).toBe(false)
    expect(sharesEmptyAnswer({ tag: ['drone'] })).toBe(false)
    expect(sharesEmptyAnswer({ artist: 'Sote' })).toBe(false)
    expect(sharesEmptyAnswer({ location: 'Berghain' })).toBe(false)
    expect(sharesEmptyAnswer({ lat: 52.51, lng: 13.44, radius: 10 })).toBe(
      false,
    )
    expect(sharesEmptyAnswer({ mode: 'onlineish' })).toBe(false)
  })
})

describe('admitMapFilters', () => {
  it('shares the admitted filters and keeps the rest to itself', () => {
    expect(admitMapFilters({ lat: 52.51, lng: 13.44 })).toEqual({
      params: [admitFilters({ lat: 52.51, lng: 13.44 })],
      shared: true,
    })
    expect(admitMapFilters({ lat: 52.510001, lng: 13.44 })).toEqual({
      params: [{ lat: 52.510001, lng: 13.44 }],
      shared: false,
    })
  })
})

describe('admitFeedPage', () => {
  it('admits a first page at a size the readers ask for', async () => {
    const admission = admitFeedPage({}, DEFAULT_PAGE_SIZE, null)

    expect(admission.params).toEqual([
      'feedPage',
      admitFilters({}),
      DEFAULT_PAGE_SIZE,
      null,
    ])
  })

  it('shares no entry for a page size nothing issues', async () => {
    expect(admitFeedPage({}, 37, null)).toMatchObject({
      params: ['feedPage', {}, 37, null],
      shared: false,
    })
  })

  it('shares no entry for filters it cannot key', async () => {
    const off = { lat: 52.510001, lng: 13.44 }

    expect(admitFeedPage(off, DEFAULT_PAGE_SIZE, null)).toMatchObject({
      params: ['feedPage', off, DEFAULT_PAGE_SIZE, null],
      shared: false,
    })
  })

  it('refuses a cursor no page of ours minted', async () => {
    const { client } = fakeRedis()
    redis.client = client
    const forged = cursorFor('at://did:plc:forged/collection/rkey')

    const admission = admitFeedPage({}, DEFAULT_PAGE_SIZE, resumeFrom(forged))

    expect(await shared(admission)).toBe(false)
    expect(client.set).not.toHaveBeenCalled()
  })

  it('admits the cursor the page before it announced', async () => {
    const { client } = fakeRedis()
    redis.client = client
    const minted = cursorFor('at://did:plc:venue/collection/rkey')
    const first = admitFeedPage({}, DEFAULT_PAGE_SIZE, null)

    await first.issue(minted)
    const next = admitFeedPage({}, DEFAULT_PAGE_SIZE, resumeFrom(minted))

    expect(next.params).toEqual([
      'feedPage',
      admitFilters({}),
      DEFAULT_PAGE_SIZE,
      minted,
    ])
    expect(await shared(next)).toBe(true)
  })

  it('admits it under the scope that announced it and no other', async () => {
    const { client } = fakeRedis()
    redis.client = client
    const minted = cursorFor('at://did:plc:venue/collection/rkey')
    const first = admitFeedPage({ q: 'drone' }, DEFAULT_PAGE_SIZE, null)
    await first.issue(minted)

    const elsewhere = admitFeedPage(
      { q: 'techno' },
      DEFAULT_PAGE_SIZE,
      resumeFrom(minted),
    )
    const here = admitFeedPage(
      { q: 'drone' },
      DEFAULT_PAGE_SIZE,
      resumeFrom(minted),
    )

    expect(await shared(elsewhere)).toBe(false)
    expect(await shared(here)).toBe(true)
  })

  it('announces the cursor another instance will be asked for', async () => {
    const { client, values } = fakeRedis()
    redis.client = client
    const minted = cursorFor('at://did:plc:venue/collection/announced')

    await admitFeedPage({}, DEFAULT_PAGE_SIZE, null).issue(minted)

    expect([...values.keys()]).toEqual([
      expect.stringMatching(/^test:cache:v\d+:issued:/),
    ])
    // Longer than an entry lives: the page handing the cursor out outlives its
    // own entry, and the viewer reading it takes longer again.
    expect(client.set).toHaveBeenCalledWith(
      expect.stringMatching(/^test:cache:v\d+:issued:/),
      '1',
      { EX: CACHE_TTL_SECONDS * 2 },
    )
  })

  it('announces a cursor once per window, not once per request', async () => {
    const { client } = fakeRedis()
    redis.client = client
    const minted = cursorFor('at://did:plc:venue/collection/oncepercycle')

    for (let i = 0; i < 3; i++) {
      await admitFeedPage({}, DEFAULT_PAGE_SIZE, null).issue(minted)
    }

    expect(client.set).toHaveBeenCalledTimes(1)
  })

  it('admits it on an instance that never served the page before it', async () => {
    const { client } = fakeRedis()
    redis.client = client
    const minted = cursorFor('at://did:plc:venue/collection/otherinstance')
    await admitFeedPage({}, DEFAULT_PAGE_SIZE, null).issue(minted)

    vi.resetModules()
    const fresh = await import('./cache-admission.ts')
    const admission = await fresh.admitFeedPage(
      {},
      DEFAULT_PAGE_SIZE,
      resumeFrom(minted),
    )

    expect(await shared(admission)).toBe(true)
    expect(client.get).toHaveBeenCalled()
  })

  it('shares no cursor page with no redis to have announced it', async () => {
    const minted = cursorFor('at://did:plc:venue/collection/norediscursor')

    const admission = admitFeedPage(
      { q: 'noredis' },
      DEFAULT_PAGE_SIZE,
      resumeFrom(minted),
    )

    expect(await shared(admission)).toBe(false)
  })

  it('retries a failed announce once the cooldown is up, not before', async () => {
    vi.useFakeTimers()
    const { client } = fakeRedis()
    client.set.mockRejectedValueOnce(new Error('down'))
    redis.client = client
    const minted = cursorFor('at://did:plc:venue/collection/retried')

    await admitFeedPage({}, DEFAULT_PAGE_SIZE, null).issue(minted)
    await admitFeedPage({}, DEFAULT_PAGE_SIZE, null).issue(minted)
    expect(client.set).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(5_001)
    await admitFeedPage({}, DEFAULT_PAGE_SIZE, null).issue(minted)

    expect(client.set).toHaveBeenCalledTimes(2)
  })

  it('admits the cursor it issued even while that write keeps failing', async () => {
    const { client } = fakeRedis()
    client.set.mockRejectedValue(new Error('down'))
    client.get.mockResolvedValue(null)
    redis.client = client
    const minted = cursorFor('at://did:plc:venue/collection/writedown')

    await admitFeedPage({ q: 'writedown' }, DEFAULT_PAGE_SIZE, null).issue(
      minted,
    )

    expect(
      await shared(
        admitFeedPage(
          { q: 'writedown' },
          DEFAULT_PAGE_SIZE,
          resumeFrom(minted),
        ),
      ),
    ).toBe(true)
  })
})

describe('admitVenuePage', () => {
  it('admits a first page and the cursor it announces', async () => {
    const { client } = fakeRedis()
    redis.client = client
    const minted = cursorFor('at://did:plc:venue/collection/venuerkey')
    const first = admitVenuePage('did:plc:venue', DEFAULT_PAGE_SIZE, null)
    expect(first).toMatchObject({
      params: ['venueEvents', 'did:plc:venue', DEFAULT_PAGE_SIZE, null],
      shared: true,
    })

    await first.issue(minted)

    expect(
      await shared(
        admitVenuePage('did:plc:venue', DEFAULT_PAGE_SIZE, resumeFrom(minted)),
      ),
    ).toBe(true)
    expect(
      await shared(
        admitVenuePage('did:plc:other', DEFAULT_PAGE_SIZE, resumeFrom(minted)),
      ),
    ).toBe(false)
  })
})
