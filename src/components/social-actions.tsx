import { useState } from 'react'
import {
  Check,
  Heart,
  MessageCircle,
  Repeat2,
  Share2,
  Star,
} from 'lucide-react'
import { useSaveToggle } from '#/lib/curation/use-save-toggle'
import { cn } from '#/lib/utils'
import type { LucideIcon } from 'lucide-react'

const ACTION_CLASS =
  'inline-flex size-7 items-center justify-center rounded-full transition'
const IDLE_CLASS = 'text-muted-foreground hover:text-foreground'

// Social action row per App View v0: like · save-star · comment · repost ·
// share. Save and share work today; like/comment/repost need app.bsky
// ingestion and render as inert placeholders until that lands, so the row
// reads as the design without pretending to record anything. Counts render
// only when positive — there is no count source yet.
export function SocialActions({
  did,
  rkey,
  signedIn,
  initialSaved,
}: {
  did: string
  rkey: string
  signedIn: boolean
  initialSaved: boolean
}) {
  const save = useSaveToggle(did, rkey, initialSaved)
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
    <div className="flex items-center gap-1.5">
      <PlaceholderAction icon={Heart} label="Like" />
      <button
        type="button"
        className={cn(
          ACTION_CLASS,
          save.saved ? 'text-yellow-400 hover:text-yellow-300' : IDLE_CLASS,
          (!signedIn || save.pending) && !save.saved && 'opacity-60',
        )}
        disabled={!signedIn || save.pending}
        onClick={save.toggle}
        aria-pressed={save.saved}
        title={signedIn ? (save.saved ? 'Saved' : 'Save') : 'Sign in to save'}
        aria-label={save.saved ? 'Remove from saved events' : 'Save event'}
      >
        <Star
          className={cn('size-4', save.saved && 'fill-current')}
          aria-hidden
        />
      </button>
      <PlaceholderAction icon={MessageCircle} label="Comment" />
      <PlaceholderAction icon={Repeat2} label="Repost" />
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
          <Share2 className="size-4" aria-hidden />
        )}
      </button>
    </div>
  )
}

function PlaceholderAction({
  icon: Icon,
  label,
}: {
  icon: LucideIcon
  label: string
}) {
  return (
    <button
      type="button"
      className={cn(ACTION_CLASS, 'cursor-default text-muted-foreground/40')}
      disabled
      title={`${label}s are coming soon`}
      aria-label={`${label} (coming soon)`}
    >
      <Icon className="size-4" aria-hidden />
    </button>
  )
}
