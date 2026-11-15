import { useId } from 'react'
import { ImageIcon } from 'lucide-react'
import { useFeedView } from '#/lib/curation/feed-view'
import { useTranslate } from '#/lib/i18n/context'
import { cn } from '#/lib/utils'

// The Images row of the account menu: on, every event surface draws its card
// grid; off, each one falls back to the Saved page's agenda list (VEN-1127).
//
// A switch rather than the pair of layout buttons this replaces, and in the
// menu rather than on the feed's heading: it is a setting that governs every
// card on the site, not a property of the one feed it used to ride.
export function ImagesMenuItem() {
  const t = useTranslate()
  const switchId = useId()
  const { view, setView } = useFeedView()
  const on = view === 'grid'
  return (
    <div className="flex h-8 items-center justify-between gap-2 px-2 py-1.5">
      <label htmlFor={switchId} className="flex items-center gap-2 text-sm">
        <ImageIcon className="size-4" aria-hidden />
        {t('images.label')}
      </label>
      <button
        id={switchId}
        type="button"
        role="switch"
        aria-checked={on}
        onClick={() => setView(on ? 'list' : 'grid')}
        className={cn(
          'relative h-5 w-9 shrink-0 cursor-pointer rounded-full border border-input outline-none transition focus-visible:ring-[3px] focus-visible:ring-ring/50',
          on ? 'bg-foreground' : 'bg-secondary',
        )}
      >
        <span
          aria-hidden
          className={cn(
            'absolute top-0.5 left-0.5 size-3.5 rounded-full transition-transform',
            on ? 'translate-x-4 bg-background' : 'bg-foreground',
          )}
        />
      </button>
    </div>
  )
}
