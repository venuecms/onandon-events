import { isObject } from '../utils.ts'

// Server-side auth seam. Record-writing features (RSVP, saved feeds, venue
// claims) depend only on this interface, so they were able to land before
// the OAuth login flow (VEN-824/VEN-845) that now implements it.

export type RecordRef = { uri: string; cid: string }

/**
 * A blob as a record embeds it — lexicon JSON, not the client's `BlobRef`
 * instance. The seam deals in the JSON because that is what goes into the
 * record a write path builds, and because a fake can produce one.
 */
export type UploadedBlob = {
  $type: 'blob'
  ref: { $link: string }
  mimeType: string
  size: number
}

/**
 * Read an upload response's blob as the JSON a record embeds, or null when it
 * is not one. `BlobRef.toJSON()` is typed `unknown` and a PDS is free to
 * answer anything, so the shape is checked rather than cast: a record built
 * around a blob ref with no `$link` would be written, accepted, and serve a
 * cover nothing can fetch.
 */
export function toUploadedBlob(value: unknown): UploadedBlob | null {
  if (!isObject(value)) return null
  const ref = value.ref
  const link = isObject(ref) ? ref.$link : undefined
  if (typeof link !== 'string' || !link) return null
  if (typeof value.mimeType !== 'string' || typeof value.size !== 'number') {
    return null
  }
  return {
    $type: 'blob',
    ref: { $link: link },
    mimeType: value.mimeType,
    size: value.size,
  }
}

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
  /** Put bytes in the viewer's repo and get the ref a record embeds. */
  uploadBlob: (input: {
    bytes: Uint8Array
    mimeType: string
  }) => Promise<UploadedBlob>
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
  // The one call whose body is bytes rather than a record, so it takes them
  // positionally with the mime type as the request's encoding. `blob` is the
  // client's BlobRef instance; only its JSON form belongs in a record, and
  // both halves are optional because a PDS can answer without either — which
  // is the case the binding below raises for rather than dereferences.
  uploadBlob: (
    data: Uint8Array,
    opts: { encoding: string },
  ) => Promise<{ data: { blob?: { toJSON?: () => unknown } } }>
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
    uploadBlob: async ({ bytes, mimeType }) => {
      const res = await repo.uploadBlob(bytes, { encoding: mimeType })
      const blob = toUploadedBlob(res.data.blob?.toJSON?.())
      if (!blob) throw new Error('the PDS returned an unreadable blob ref')
      return blob
    },
  }
}
