import { describe, expect, it } from 'vitest'
import type { AtprotoSession } from '../atproto/session.ts'
import { claimVenue } from './claim.ts'
import { presenceFromRecord } from './profile.ts'
import { VENUE_PROFILE_COLLECTION, VENUE_PROFILE_RKEY } from './types.ts'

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
    async uploadBlob({ mimeType }) {
      throw new Error(`unexpected uploadBlob ${mimeType}`)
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

  it('returns a record the presence reader accepts', async () => {
    // submitVenueClaim hands this record's parsed form straight back to the
    // claim form, because fetchVenueProfile is publicly CDN-cached and a
    // refetch could be answered from the edge with the pre-claim presence
    // (VEN-862). That read-your-writes only holds if what the writer returns
    // and what the mirror reader produces are the same presence.
    const session = fakeSession()
    const record = await claimVenue(
      session,
      { name: 'OHM', url: 'https://ohm.berlin' },
      new Date('2026-10-03T12:00:00.000Z'),
    )
    expect(presenceFromRecord(record)).toEqual({
      name: 'OHM',
      url: 'https://ohm.berlin',
    })
    // And a blank claim reads back as no presence at all, which is what makes
    // the header fall through to the appview identity rather than render an
    // empty claimed venue.
    expect(
      presenceFromRecord(
        await claimVenue(session, {}, new Date('2026-10-03T12:00:00.000Z')),
      ),
    ).toBeNull()
  })
})
