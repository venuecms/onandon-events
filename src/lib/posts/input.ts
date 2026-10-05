import { isValidRecordKey } from '@atproto/syntax'
import { parseAtUri } from '#/lib/events/parse'
import { isObject } from '#/lib/utils'
import { POST_ACTIONS, POST_COLLECTION } from './types'
import type { PostAction } from './types'

// `knownRkey` is the client's view of the viewer's existing reaction
// record (from a prior toggle in this session): a string targets it, null
// asserts none exists, absent means unknown and triggers the bounded
// collection scan. Same trade as the RSVP path (VEN-845): stale client
// state degrades to a duplicate or missed rewrite in the viewer's own
// repo, in exchange for not paying the scan on every click.
export type PostActionInput = {
  uri: string
  cid: string
  action: PostAction
  knownRkey?: string | null
}

// Kept out of functions.ts on purpose: the serverFn module is imported by
// client components, and plain exports there are the module shape that
// pinned server-only imports into the client graph in VEN-841 (see
// rsvp/input.ts for the same split).
export function toPostActionInput(data: unknown): PostActionInput {
  if (!isObject(data)) throw new Error('invalid post action input')
  const uri = typeof data.uri === 'string' ? data.uri.trim() : ''
  const cid = typeof data.cid === 'string' ? data.cid.trim() : ''
  // A full record-ref parse, not a scheme sniff — and the subject must be
  // a post: these inputs become public like/repost records in the
  // viewer's repo, and a crafted subject (an event uri, garbage segments)
  // would mint a permanent record the appview never counts and a later
  // toggle can't clean.
  const ref = parseAtUri(uri)
  if (!ref || ref.collection !== POST_COLLECTION) {
    throw new Error('a post uri is required')
  }
  if (!cid) throw new Error('the post cid is required')
  const action = data.action
  if (
    typeof action !== 'string' ||
    !(POST_ACTIONS as readonly string[]).includes(action)
  ) {
    throw new Error('action must be like or repost')
  }
  const out: PostActionInput = { uri, cid, action: action as PostAction }
  if (data.knownRkey !== undefined) {
    if (data.knownRkey === null) {
      out.knownRkey = null
    } else if (
      // Real record-key validation — a malformed value must fail loudly
      // here, not surface as a PDS error mid-write (same guard as
      // rsvp/input.ts).
      typeof data.knownRkey === 'string' &&
      isValidRecordKey(data.knownRkey)
    ) {
      out.knownRkey = data.knownRkey
    } else {
      throw new Error('invalid reaction rkey')
    }
  }
  return out
}
