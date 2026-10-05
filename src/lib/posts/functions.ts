import { createServerFn } from '@tanstack/react-start'
import { getSession } from '#/lib/auth/session'
import { toPostActionInput } from './input'
import { toggleSubjectRecord } from './interactions'
import { POST_ACTION_COLLECTIONS } from './types'
import type { ToggledReaction } from './interactions'

// Like/repost a quoting post as the viewer — ordinary app.bsky.feed.like /
// app.bsky.feed.repost records in their own repo, so the reaction is real
// network state (visible on bsky.app, counted by the appview) rather than
// anything proprietary here. The result carries the toggle outcome and the
// record key for the client to thread back (see toPostActionInput); the
// count shown in the feed adjusts optimistically client-side and corrects
// on the next appview read.
export const togglePostAction = createServerFn({ method: 'POST' })
  .validator(toPostActionInput)
  .handler(async ({ data }): Promise<ToggledReaction> => {
    const session = await getSession()
    if (!session) throw new Error('Sign in to react to posts')
    return toggleSubjectRecord(
      session,
      POST_ACTION_COLLECTIONS[data.action],
      { uri: data.uri, cid: data.cid },
      new Date(),
      data.knownRkey,
    )
  })
