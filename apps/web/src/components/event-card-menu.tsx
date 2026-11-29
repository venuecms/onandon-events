import { useState } from 'react'
import { LoaderCircleIcon, MoreHorizontal, Trash2 } from 'lucide-react'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '#/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
import { useEventDelete } from '#/lib/events/use-delete-event'
import { useTranslate } from '#/lib/i18n/context'
import { cn } from '#/lib/utils'

// No z-index: rendered after the header, it already paints above the title
// link's `::after`, and a z-index would lid the whole card.
const TRIGGER = cn(
  'absolute end-2 top-2 flex size-7 items-center justify-center rounded-full',
  'bg-background/85 text-foreground/70 ring-1 ring-border backdrop-blur',
  'transition hover:bg-background hover:text-foreground',
  'focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
)

export function EventCardMenu({
  did,
  rkey,
  name,
}: {
  did: string
  rkey: string
  name: string
}) {
  const t = useTranslate()
  const [confirming, setConfirming] = useState(false)
  const { pending, error, remove, forget } = useEventDelete(did, rkey)

  // Closing forgets the last error, or it is re-announced on the next open. It
  // closes mid-write too, or a slow PDS leaves a modal with no exit.
  function change(next: boolean) {
    if (!next) forget()
    setConfirming(next)
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          type="button"
          aria-label={t('eventMenu.label', { name })}
          className={TRIGGER}
        >
          <MoreHorizontal className="size-4" aria-hidden />
        </DropdownMenuTrigger>
        {/* captureFilter drops data-smash subtrees; Radix keeps this mounted
            for its fade. */}
        <DropdownMenuContent align="end" data-smash="menu">
          <DropdownMenuItem
            onSelect={() => setConfirming(true)}
            className="text-destructive focus:text-destructive"
          >
            {/* On the icon: DropdownMenuItem's `[&_svg:not([class*='text-'])]`
                rule beats a `[&_svg]` variant on the row. */}
            <Trash2 aria-hidden className="text-destructive" />
            {t('eventMenu.delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={confirming} onOpenChange={change}>
        <DialogContent data-smash="menu">
          <DialogTitle>{t('eventMenu.confirmTitle')}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {t('eventMenu.confirmBody', { name })}
          </DialogDescription>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          {/* Cancel first in the DOM so Radix focuses it: the press that opened
              the dialog must not also confirm it. */}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" onClick={() => change(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              aria-disabled={pending}
              onClick={() => void remove()}
            >
              {pending ? (
                <LoaderCircleIcon className="animate-spin" aria-hidden />
              ) : null}
              {pending ? t('eventMenu.deleting') : t('eventMenu.confirm')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
