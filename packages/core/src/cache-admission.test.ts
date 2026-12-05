import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  admitFeedPage,
  admitFilters,
  admitMapFilters,
  admitVenuePage,
} from './cache-admission.ts'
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
  vi.restoreAllMocks()
})

describe('admitFilters', () => {
  it('admits the grid, the radius options and the folded text', () => {
    expect(
      admitFilters({
        q: ' Drone ',
        location: 'Berlin',
        mode: 'INPERSON',
        artist: 'Sote',
        tag: ['Techno', 'drone'],
        lat: 52.51,
        lng: 13.44,
        radius: 25,
      }),
    ).toEqual({
      q: 'drone',
      location: 'berlin',
      mode: 'inperson',
      artist: 'sote',
      tag: ['drone', 'techno'],
      lat: 52.51,
      lng: 13.44,
      radius: 25,
    })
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
    expect(admitFilters({ location: 'x'.repeat(129) })).toBeNull()
    expect(admitFilters({ tag: ['x'.repeat(129)] })).toBeNull()
  })

  it('refuses more tags than a picker selects', () => {
    const tags = Array.from({ length: 9 }, (_, i) => `tag${i}`)
    expect(admitFilters({ tag: tags })).toBeNull()
    expect(admitFilters({ tag: tags.slice(0, 8) })).not.toBeNull()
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
    const admission = await admitFeedPage({}, DEFAULT_PAGE_SIZE, null)

    expect(admission.params).toEqual([
      'feedPage',
      admitFilters({}),
      DEFAULT_PAGE_SIZE,
      null,
    ])
  })

  it('shares no entry for a page size nothing issues', async () => {
    expect(await admitFeedPage({}, 37, null)).toMatchObject({
      params: ['feedPage', {}, 37, null],
      shared: false,
    })
  })

  it('shares no entry for filters it cannot key', async () => {
    const off = { lat: 52.510001, lng: 13.44 }

    expect(await admitFeedPage(off, DEFAULT_PAGE_SIZE, null)).toMatchObject({
      params: ['feedPage', off, DEFAULT_PAGE_SIZE, null],
      shared: false,
    })
  })

  it('refuses a cursor no page of ours minted', async () => {
    const { client } = fakeRedis()
    redis.client = client
    const forged = cursorFor('at://did:plc:forged/collection/rkey')

    const admission = await admitFeedPage(
      {},
      DEFAULT_PAGE_SIZE,
      resumeFrom(forged),
    )

    expect(admission.shared).toBe(false)
    expect(client.set).not.toHaveBeenCalled()
  })

  it('admits the cursor the page before it announced', async () => {
    const { client } = fakeRedis()
    redis.client = client
    const minted = cursorFor('at://did:plc:venue/collection/rkey')
    const first = await admitFeedPage({}, DEFAULT_PAGE_SIZE, null)

    await first.issue(minted)
    const next = await admitFeedPage({}, DEFAULT_PAGE_SIZE, resumeFrom(minted))

    expect(next).toMatchObject({
      params: ['feedPage', admitFilters({}), DEFAULT_PAGE_SIZE, minted],
      shared: true,
    })
  })

  it('admits it under the scope that announced it and no other', async () => {
    const { client } = fakeRedis()
    redis.client = client
    const minted = cursorFor('at://did:plc:venue/collection/rkey')
    const first = await admitFeedPage({ q: 'drone' }, DEFAULT_PAGE_SIZE, null)
    await first.issue(minted)

    const elsewhere = await admitFeedPage(
      { q: 'techno' },
      DEFAULT_PAGE_SIZE,
      resumeFrom(minted),
    )
    const here = await admitFeedPage(
      { q: 'drone' },
      DEFAULT_PAGE_SIZE,
      resumeFrom(minted),
    )

    expect(elsewhere.shared).toBe(false)
    expect(here.shared).toBe(true)
  })

  it('announces the cursor another instance will be asked for', async () => {
    const { client, values } = fakeRedis()
    redis.client = client
    const minted = cursorFor('at://did:plc:venue/collection/announced')

    await (await admitFeedPage({}, DEFAULT_PAGE_SIZE, null)).issue(minted)

    expect([...values.keys()]).toEqual([
      expect.stringMatching(/^test:cache:v\d+:issued:/),
    ])
    expect(client.set).toHaveBeenCalledWith(
      expect.stringMatching(/^test:cache:v\d+:issued:/),
      '1',
      { EX: 120 },
    )
  })

  it('announces a cursor once per window, not once per request', async () => {
    const { client } = fakeRedis()
    redis.client = client
    const minted = cursorFor('at://did:plc:venue/collection/oncepercycle')

    for (let i = 0; i < 3; i++) {
      await (await admitFeedPage({}, DEFAULT_PAGE_SIZE, null)).issue(minted)
    }

    expect(client.set).toHaveBeenCalledTimes(1)
  })

  it('admits it on an instance that never served the page before it', async () => {
    const { client } = fakeRedis()
    redis.client = client
    const minted = cursorFor('at://did:plc:venue/collection/otherinstance')
    await (await admitFeedPage({}, DEFAULT_PAGE_SIZE, null)).issue(minted)

    vi.resetModules()
    const fresh = await import('./cache-admission.ts')
    const admission = await fresh.admitFeedPage(
      {},
      DEFAULT_PAGE_SIZE,
      resumeFrom(minted),
    )

    expect(admission.shared).toBe(true)
    expect(client.get).toHaveBeenCalled()
  })

  it('shares no cursor page with no redis to have announced it', async () => {
    const minted = cursorFor('at://did:plc:venue/collection/norediscursor')

    const admission = await admitFeedPage(
      { q: 'noredis' },
      DEFAULT_PAGE_SIZE,
      resumeFrom(minted),
    )

    expect(admission.shared).toBe(false)
  })

  it('announces again when the write that would have told the others failed', async () => {
    const { client } = fakeRedis()
    client.set.mockRejectedValueOnce(new Error('down'))
    redis.client = client
    const minted = cursorFor('at://did:plc:venue/collection/retried')

    await (await admitFeedPage({}, DEFAULT_PAGE_SIZE, null)).issue(minted)
    await (await admitFeedPage({}, DEFAULT_PAGE_SIZE, null)).issue(minted)

    expect(client.set).toHaveBeenCalledTimes(2)
  })

  it('admits the cursor it issued even while that write keeps failing', async () => {
    const { client } = fakeRedis()
    client.set.mockRejectedValue(new Error('down'))
    client.get.mockResolvedValue(null)
    redis.client = client
    const minted = cursorFor('at://did:plc:venue/collection/writedown')

    await (
      await admitFeedPage({ q: 'writedown' }, DEFAULT_PAGE_SIZE, null)
    ).issue(minted)

    expect(
      (
        await admitFeedPage(
          { q: 'writedown' },
          DEFAULT_PAGE_SIZE,
          resumeFrom(minted),
        )
      ).shared,
    ).toBe(true)
  })
})

describe('admitVenuePage', () => {
  it('admits a first page and the cursor it announces', async () => {
    const { client } = fakeRedis()
    redis.client = client
    const minted = cursorFor('at://did:plc:venue/collection/venuerkey')
    const first = await admitVenuePage('did:plc:venue', DEFAULT_PAGE_SIZE, null)
    expect(first).toMatchObject({
      params: ['venueEvents', 'did:plc:venue', DEFAULT_PAGE_SIZE, null],
      shared: true,
    })

    await first.issue(minted)

    expect(
      (
        await admitVenuePage(
          'did:plc:venue',
          DEFAULT_PAGE_SIZE,
          resumeFrom(minted),
        )
      ).shared,
    ).toBe(true)
    expect(
      (
        await admitVenuePage(
          'did:plc:other',
          DEFAULT_PAGE_SIZE,
          resumeFrom(minted),
        )
      ).shared,
    ).toBe(false)
  })
})
