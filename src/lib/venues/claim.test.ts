import { describe, expect, it } from 'vitest'
import type { AtprotoSession } from '#/lib/auth/session'
import { claimVenue } from './claim'
import { VENUE_PROFILE_COLLECTION, VENUE_PROFILE_RKEY } from './types'

const VENUE_DID = 'did:plc:venue'

type Put = { collection: string; rkey: string; record: Record<string, unknown> }

function fakeSession(): AtprotoSession & { puts: Put[] } {
  const puts: Put[] = []
  return {
    did: VENUE_DID,
    puts,
    async createRecord({ collection }) {
      throw new Error(`unexpected createRecord ${collection}`)
    },
    async putRecord(input) {
      puts.push(input)
      return {
        uri: `at://${VENUE_DID}/${input.collection}/${input.rkey}`,
        cid: 'bafyput',
      }
    },
    async deleteRecord({ collection, rkey }) {
      throw new Error(`unexpected deleteRecord ${collection}/${rkey}`)
    },
    async listRecords() {
      return { records: [] }
    },
  }
}

describe('claimVenue', () => {
  it('upserts the presence record at the fixed rkey and returns it', async () => {
    const session = fakeSession()
    const record = await claimVenue(
      session,
      { name: 'OHM', description: 'Berlin', url: 'https://ohm.berlin' },
      new Date('2026-10-03T12:00:00.000Z'),
    )
    expect(record).toEqual({
      $type: VENUE_PROFILE_COLLECTION,
      name: 'OHM',
      description: 'Berlin',
      url: 'https://ohm.berlin',
      createdAt: '2026-10-03T12:00:00.000Z',
    })
    expect(session.puts).toEqual([
      {
        collection: VENUE_PROFILE_COLLECTION,
        rkey: VENUE_PROFILE_RKEY,
        record,
      },
    ])
  })

  it('omits unset fields so a minimal claim stays minimal', async () => {
    const session = fakeSession()
    const record = await claimVenue(
      session,
      {},
      new Date('2026-10-03T12:00:00.000Z'),
    )
    expect(record).toEqual({
      $type: VENUE_PROFILE_COLLECTION,
      createdAt: '2026-10-03T12:00:00.000Z',
    })
  })
})
