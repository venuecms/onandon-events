import { useEffect, useRef } from 'react'
import { LayoutGridIcon, ListIcon } from 'lucide-react'
import { cn } from '#/lib/utils'
import { useTranslate } from '#/lib/i18n/context'
import type { FeedView } from '#/lib/curation/feed-view'
import type { ReactNode } from 'react'

// A press redraws the feed in the other shape, which unmounts the half of the
// page this control rides — so the button that was clicked is gone, and focus
// lands on <body>. A keyboard viewer would have to tab from the top of the
// document to reach the switch again.
//
// Module scope, because the control that comes back is a different instance: a
// ref would be `false` there. Untouched on the server, which runs no handler.
let pressedHere = false

// Which shape the feed draws in. A pair of buttons rather than one switch,
// because a single control has to be labelled with the state it is *not* in —
// and "List view" on a pressed control reads as the state it is.
//
// Icon-only, sized against the compact CalendarExport it stands beside: this
// rides a section heading, which is already carrying a line of text.
export function FeedViewSwitch({
  view,
  onChange,
}: {
  view: FeedView
  onChange: (view: FeedView) => void
}) {
  const t = useTranslate()
  const current = useRef<HTMLButtonElement | null>(null)
  // No dependency list: the remount this restores from is the render that
  // follows the press, and there is nothing in scope that changed across it.
  useEffect(() => {
    if (!pressedHere) return
    pressedHere = false
    current.current?.focus()
  })
  const press = (next: FeedView) => {
    pressedHere = true
    onChange(next)
  }
  return (
    <div
      role="group"
      aria-label={t('home.viewLabel')}
      className="inline-flex shrink-0 items-center gap-0.5"
    >
      <ViewButton
        active={view === 'grid'}
        label={t('home.viewGrid')}
        buttonRef={current}
        onClick={() => press('grid')}
      >
        <LayoutGridIcon className="size-3.5" aria-hidden />
      </ViewButton>
      <ViewButton
        active={view === 'list'}
        label={t('home.viewList')}
        buttonRef={current}
        onClick={() => press('list')}
      >
        <ListIcon className="size-3.5" aria-hidden />
      </ViewButton>
    </div>
  )
}

function ViewButton({
  active,
  label,
  buttonRef,
  onClick,
  children,
}: {
  active: boolean
  label: string
  // Taken by the pressed one only, so the restore above lands on the button
  // that now reads as on rather than the one that was clicked.
  buttonRef: { current: HTMLButtonElement | null }
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      ref={active ? buttonRef : undefined}
      aria-pressed={active}
      aria-label={label}
      onClick={onClick}
      className={cn(
        // `cursor-pointer` for the same reason TagChipButton carries it:
        // Tailwind v4's Preflight hands a `button` the plain arrow.
        'flex size-6 cursor-pointer items-center justify-center rounded-sm transition',
        active
          ? 'bg-foreground/10 text-foreground'
          : 'text-muted-foreground hover:bg-foreground/5 hover:text-foreground',
      )}
    >
      {children}
    </button>
  )
}
