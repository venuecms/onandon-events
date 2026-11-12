import { isObject } from '../utils.ts'

// Server-side auth seam. Record-writing features (RSVP, saved feeds, venue
// claims) depend only on this interface, so they were able to land before
// the OAuth login flow (VEN-824/VEN-845) that now implements it.

export type RecordRef = { uri: string; cid: string }

export type ListedRecord = {
  uri: string
  cid: string
  value: Record<string, unknown>
}

// The subset of com.atproto.repo.* a signed-in viewer's session must expose.
// All calls operate on the viewer's own repo.
export type AtprotoSession = {
  did: string
  createRecord: (input: {
    collection: string
    record: Record<string, unknown>
  }) => Promise<RecordRef>
  putRecord: (input: {
    collection: string
    rkey: string
    record: Record<string, unknown>
  }) => Promise<RecordRef>
  deleteRecord: (input: { collection: string; rkey: string }) => Promise<void>
  listRecords: (input: {
    collection: string
    limit?: number
    cursor?: string
  }) => Promise<{ records: ListedRecord[]; cursor?: string }>
}

// Structural slice of `Agent.com.atproto.repo` — the four calls the seam
// needs, declared narrowly so tests can fake a repo without an Agent.
export type RepoClient = {
  createRecord: (input: {
    repo: string
    collection: string
    record: Record<string, unknown>
  }) => Promise<{ data: { uri: string; cid: string } }>
  putRecord: (input: {
    repo: string
    collection: string
    rkey: string
    record: Record<string, unknown>
  }) => Promise<{ data: { uri: string; cid: string } }>
  deleteRecord: (input: {
    repo: string
    collection: string
    rkey: string
  }) => Promise<unknown>
  listRecords: (input: {
    repo: string
    collection: string
    limit?: number
    cursor?: string
  }) => Promise<{
    data: {
      records: Array<{ uri: string; cid: string; value: unknown }>
      cursor?: string
    }
  }>
}

/** Bind the seam to a repo client, pinning every call to the viewer's repo. */
export function atprotoSessionFromRepo(
  did: string,
  repo: RepoClient,
): AtprotoSession {
  return {
    did,
    createRecord: async ({ collection, record }) => {
      const res = await repo.createRecord({ repo: did, collection, record })
      return { uri: res.data.uri, cid: res.data.cid }
    },
    putRecord: async ({ collection, rkey, record }) => {
      const res = await repo.putRecord({ repo: did, collection, rkey, record })
      return { uri: res.data.uri, cid: res.data.cid }
    },
    deleteRecord: async ({ collection, rkey }) => {
      await repo.deleteRecord({ repo: did, collection, rkey })
    },
    listRecords: async ({ collection, limit, cursor }) => {
      const res = await repo.listRecords({
        repo: did,
        collection,
        limit,
        cursor,
      })
      return {
        records: res.data.records.map((rec) => ({
          uri: rec.uri,
          cid: rec.cid,
          value: isObject(rec.value) ? rec.value : {},
        })),
        cursor: res.data.cursor,
      }
    },
  }
}
