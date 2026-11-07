import { useState } from 'react'
import { Check, Heart, MessageCircle, Repeat2, Send, Star } from 'lucide-react'
import { useSaveToggle } from '#/lib/curation/use-save-toggle'
import { togglePostAction } from '#/lib/posts/functions'
import { bskyPostUrl } from '#/lib/posts/types'
import { cn } from '#/lib/utils'
import type { ActivityPost } from '#/lib/activity/types'
import type { PostAction } from '#/lib/posts/types'
import type { LucideIcon } from 'lucide-react'

const ACTION_CLASS =
  'inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-full px-1 transition'
const IDLE_CLASS = 'text-muted-foreground hover:text-foreground'

// Social action row per App View v0: like · save-star · comment · repost ·
// share. For a post-derived item (`post` present) the row is live: counts
// come from the appview, like/repost write ordinary app.bsky records as the
// viewer, and comment links out to the conversation on bsky.app. An
// event-derived item has no post to count against or react to, so its row
// is save/share only — a deliberate outcome of VEN-867, not a gap.
export function SocialActions({
  did,
  rkey,
  signedIn,
  initialSaved,
  post,
}: {
  did: string
  rkey: string
  signedIn: boolean
  initialSaved: boolean
  post?: ActivityPost
}) {
  // The feed payload carries the saved flag for every row, so this row owns
  // its confirmed value; the hook only reports writes back. What the star
  // renders is the hook's `saved` — the in-flight hope when there is one,
  // this row's confirmed value otherwise (VEN-1047).
  const [confirmedSaved, setConfirmedSaved] = useState(initialSaved)
  const save = useSaveToggle(did, rkey, confirmedSaved, setConfirmedSaved)
  const saved = save.saved
  const [shared, setShared] = useState(false)

  async function share() {
    const url = `${window.location.origin}/events/${encodeURIComponent(did)}/${encodeURIComponent(rkey)}`
    try {
      // The lib types declare share unconditionally; runtime support varies.
      if (typeof navigator.share === 'function') {
        await navigator.share({ url })
      } else {
        await navigator.clipboard.writeText(url)
      }
      setShared(true)
      setTimeout(() => setShared(false), 1500)
    } catch {
      // Dismissed share sheet / clipboard denial — nothing to report.
    }
  }

  return (
    // The negative margin takes back the buttons' hit-area padding, so the
    // first and last icons sit on the card's content edges as in the frame.
    <div className="-mx-1.5 flex items-center justify-between">
      {post ? (
        <ReactionButton
          icon={Heart}
          label="Like"
          action="like"
          post={post}
          signedIn={signedIn}
        />
      ) : null}
      <button
        type="button"
        className={cn(
          ACTION_CLASS,
          // Saved is a filled star in the page's ink, not a gold one: the
          // Riso-Style frames print the star monochrome, and the gold that
          // carried the state against the old near-black surface drops to
          // roughly 1.8:1 on paper (VEN-1030). The fill does the work.
          saved ? 'text-foreground' : IDLE_CLASS,
          (!signedIn || save.pending) && !saved && 'opacity-60',
        )}
        disabled={!signedIn || save.pending}
        onClick={save.toggle}
        aria-pressed={saved}
        title={signedIn ? (saved ? 'Saved' : 'Save') : 'Sign in to save'}
        aria-label={saved ? 'Remove from saved events' : 'Save event'}
      >
        <Star className={cn('size-4', saved && 'fill-current')} aria-hidden />
      </button>
      {post ? (
        <>
          {post.cid ? (
            // Gated on the cid like the reactions: no cid means the appview
            // couldn't resolve the post (deleted, suspended author), and a
            // reply link would land on a dead page.
            <a
              href={bskyPostUrl(post.did, post.rkey)}
              target="_blank"
              rel="noreferrer"
              className={cn(ACTION_CLASS, IDLE_CLASS)}
              title="View replies on Bluesky"
              aria-label="View replies on Bluesky"
            >
              <MessageCircle className="size-4" aria-hidden />
              <ActionCount count={post.replyCount ?? 0} />
            </a>
          ) : null}
          <ReactionButton
            icon={Repeat2}
            label="Repost"
            action="repost"
            post={post}
            signedIn={signedIn}
          />
        </>
      ) : null}
      <button
        type="button"
        className={cn(ACTION_CLASS, IDLE_CLASS)}
        onClick={share}
        title="Share"
        aria-label="Share event link"
      >
        {shared ? (
          <Check className="size-4" aria-hidden />
        ) : (
          <Send className="size-4" aria-hidden />
        )}
      </button>
    </div>
  )
}

function ActionCount({ count }: { count: number }) {
  if (count <= 0) return null
  return <span className="text-xs tabular-nums">{count}</span>
}

// One reaction's client state, updated atomically per toggle so the
// (on, rkey, delta) triple can never half-apply. `rkey` is the viewer's
// reaction record as this session knows it (string = exists, null = none,
// undefined = unknown → the server scans); `base` is the last appview
// count this delta was computed against.
type ReactionState = {
  on: boolean
  rkey: string | null | undefined
  delta: number
  base: number
}

// One live reaction. The viewer's prior state is unknown at render (the
// public appview carries no viewer facet), so the button starts neutral
// and renders whatever the toggle reports back — including the first
// toggle of a post the viewer already liked elsewhere, which removes that
// like. The count adjusts by the toggle result, clamped at zero so
// removing a reaction made elsewhere can't show a negative. Needs the
// post cid — a strongRef — so a post the appview couldn't resolve leaves
// the button inert. The returned rkey is threaded into the next toggle so
// only the first unknown-state click pays the collection scan (the same
// trade the RSVP buttons make, VEN-845). The count it derives lives on
// `post` itself, keyed by the action, so a caller can't cross-wire a
// repost button to the like count.
function ReactionButton({
  icon: Icon,
  label,
  action,
  post,
  signedIn,
}: {
  icon: LucideIcon
  label: string
  action: PostAction
  post: ActivityPost
  signedIn: boolean
}) {
  const base = (action === 'like' ? post.likeCount : post.repostCount) ?? 0
  const [state, setState] = useState<ReactionState>({
    on: false,
    rkey: undefined,
    delta: 0,
    base,
  })
  const [pending, setPending] = useState(false)
  // A refreshed base is eventually consistent: it may or may not include
  // this session's reactions, and neither is knowable without a viewer
  // facet. Resetting the delta (keeping the pressed state) means a count
  // can read transiently stale next to a filled icon, which beats the
  // alternative — double-counting the viewer's own reaction once the
  // appview indexes it.
  if (base !== state.base) setState((s) => ({ ...s, base, delta: 0 }))
  const usable = signedIn && Boolean(post.cid)

  async function toggle() {
    if (!post.cid || pending) return
    setPending(true)
    try {
      const result = await togglePostAction({
        data: {
          uri: post.uri,
          cid: post.cid,
          action,
          ...(state.rkey !== undefined ? { knownRkey: state.rkey } : {}),
        },
      })
      setState((s) => ({
        on: result.on,
        // on without an rkey means the create response was unreadable:
        // fall back to unknown so the next toggle rescans instead of
        // asserting a state that would mint a duplicate.
        rkey: result.on ? (result.rkey ?? undefined) : null,
        delta: s.delta + (result.on ? (s.on ? 0 : 1) : -1),
        base: s.base,
      }))
    } catch {
      // The write failed; the row keeps its last confirmed state.
    } finally {
      setPending(false)
    }
  }

  const count = Math.max(0, state.base + state.delta)
  return (
    <button
      type="button"
      className={cn(
        ACTION_CLASS,
        state.on ? 'text-primary' : IDLE_CLASS,
        !usable && 'cursor-default text-muted-foreground/40',
        pending && 'opacity-60',
      )}
      disabled={!usable || pending}
      onClick={toggle}
      aria-pressed={state.on}
      title={
        usable
          ? state.on
            ? `Undo ${label.toLowerCase()}`
            : label
          : signedIn
            ? `${label} unavailable`
            : `Sign in to ${label.toLowerCase()}`
      }
      aria-label={`${label} this post`}
    >
      <Icon className={cn('size-4', state.on && 'fill-current')} aria-hidden />
      <ActionCount count={count} />
    </button>
  )
}
