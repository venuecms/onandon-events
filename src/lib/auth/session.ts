import '@tanstack/react-start/server-only'

// Server-side auth seam. ATProto OAuth login (VEN-824) replaces the stub
// getSession below with a real cookie-backed OAuth session; record-writing
// features (RSVP, saved feeds) depend only on this interface so they can land
// and be tested independently of the login flow.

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

export async function getSession(): Promise<AtprotoSession | null> {
  // No OAuth yet (VEN-824); until it lands every viewer is signed out.
  return null
}
